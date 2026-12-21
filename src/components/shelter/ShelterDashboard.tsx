import { useState, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  Modal,
  ScrollView,
  Image,
  ActivityIndicator,
  Alert,
  StyleSheet,
  Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import { FontAwesome } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';

import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { mockCats } from '@/data/mockCats';
import { toCat } from '@/utils/cat';
import { requestLocation } from '@/lib/location';
import { Colors } from '@/constants/Colors';
import { useI18n } from '@/i18n';
import type { Cat, UserProfile, AdoptionRequest } from '@/types';

type EnrichedRequest = AdoptionRequest & {
  cat_name?: string;
  user_name?: string;
  user_phone?: string;
};

export default function ShelterDashboard({ profile }: { profile: UserProfile }) {
  const router = useRouter();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const [myCats, setMyCats] = useState<Cat[]>([]);
  const [loading, setLoading] = useState(true);
  const [addModal, setAddModal] = useState(false);

  const [formName, setFormName] = useState('');
  const [formAge, setFormAge] = useState('');
  const [formBreed, setFormBreed] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formHealth, setFormHealth] = useState('');
  const [formLocation, setFormLocation] = useState('');
  const [formImages, setFormImages] = useState<string[]>([]);
  const [formVideos, setFormVideos] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [existingImages, setExistingImages] = useState<string[]>([]);
  const [existingVideos, setExistingVideos] = useState<string[]>([]);
  const [formStatus, setFormStatus] = useState<'available' | 'adopted'>('available');

  const [requests, setRequests] = useState<EnrichedRequest[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [showRequests, setShowRequests] = useState(false);
  const [requestsLoading, setRequestsLoading] = useState(false);
  const [showFosters, setShowFosters] = useState(false);
  const [fosterHomes, setFosterHomes] = useState<any[]>([]);
  const [fostersLoading, setFostersLoading] = useState(false);

  const loadFosterHomes = async () => {
    if (!isSupabaseConfigured) return;
    setFostersLoading(true);
    try {
      let query = supabase
        .from('profiles')
        .select('id,display_name,address,phone,country_code,foster_duration,foster_max_cats,foster_notes')
        .eq('is_foster', true);
      if (profile.country_code) {
        query = query.or(`country_code.eq.${profile.country_code},country_code.is.null`);
      }
      const { data } = await query.order('created_at', { ascending: false }).limit(50);
      setFosterHomes(data || []);
    } catch (err) {
      console.error('Error loading foster homes:', err);
      setFosterHomes([]);
    } finally {
      setFostersLoading(false);
    }
  };

  const loadMyCats = async () => {
    if (!isSupabaseConfigured) {
      setMyCats(mockCats.map(toCat).filter((c) => c.shelter_id === profile.id));
      setLoading(false);
      return;
    }
    const { data } = await supabase.from('cats').select('*').eq('shelter_id', profile.id);
    setMyCats(data && data.length > 0 ? data.map(toCat) : []);
    setLoading(false);
  };

  const loadRequests = async () => {
    if (!isSupabaseConfigured) return;
    setRequestsLoading(true);
    try {
      const { data } = await supabase
        .from('adoption_requests')
        .select('*')
        .eq('shelter_id', profile.id)
        .order('created_at', { ascending: false });

      if (!data) {
        setRequests([]);
        setPendingCount(0);
        return;
      }

      const pending = data.filter((r) => r.status === 'pending').length;
      setPendingCount(pending);

      const enriched = await Promise.all(
        data.map(async (r) => {
          const { data: cat } = await supabase.from('cats').select('name').eq('id', r.cat_id).maybeSingle();
          const { data: user } = await supabase.from('profiles').select('display_name, phone').eq('id', r.user_id).maybeSingle();
          return {
            ...r,
            cat_name: (cat as any)?.name ?? t('common.unknownCat'),
            user_name: (user as any)?.display_name ?? t('common.unknownUser'),
            user_phone: (user as any)?.phone ?? null,
          };
        })
      );
      setRequests(enriched);
    } catch (err) {
      console.error('Error loading requests:', err);
    } finally {
      setRequestsLoading(false);
    }
  };

  useEffect(() => {
    loadMyCats();
    loadRequests();
  }, [profile.id]);

  // Realtime notification for new adoption requests
  useEffect(() => {
    if (!isSupabaseConfigured || !profile?.id) return;
    const channel = supabase
      .channel(`shelter_requests:${profile.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'adoption_requests',
          filter: `shelter_id=eq.${profile.id}`,
        },
        async (payload) => {
          const newReq = payload.new as AdoptionRequest;
          setPendingCount((c) => c + 1);
          loadRequests();
          const { data: cat } = await supabase.from('cats').select('name').eq('id', newReq.cat_id).maybeSingle();
          const catName = (cat as any)?.name ?? t('common.cat');
          Alert.alert(
            t('shelter.newRequestAlertTitle'),
            t('shelter.newRequestAlertMsg', { name: catName })
          );
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [profile?.id]);

  const handleRequestAction = async (requestId: string, newStatus: 'approved' | 'rejected') => {
    try {
      const { error } = await supabase
        .from('adoption_requests')
        .update({ status: newStatus })
        .eq('id', requestId);
      if (error) throw error;
      setRequests((prev) =>
        prev.map((r) => (r.id === requestId ? { ...r, status: newStatus } : r))
      );
      setPendingCount((c) => Math.max(0, c - 1));
    } catch (err: any) {
      Alert.alert('Error', err.message);
    }
  };

  const uploadMedia = async (uri: string, folder: string): Promise<string | null> => {
    if (!isSupabaseConfigured) return null;
    try {
      let filePath: string;
      let fileBody: ArrayBuffer | Blob;
      let contentType: string;

      if (Platform.OS === 'web') {
        const response = await fetch(uri);
        fileBody = await response.blob();
        contentType = fileBody.type || 'image/jpeg';
        const webExt = contentType.split('/')[1] || 'jpg';
        filePath = `${profile.id}/${folder}/${Date.now()}.${webExt}`;
      } else {
        const ext = uri.split('.').pop()?.toLowerCase() ?? 'jpg';
        filePath = `${profile.id}/${folder}/${Date.now()}.${ext}`;
        const mediaFile = new File(uri);
        fileBody = (await mediaFile.bytes()).buffer as ArrayBuffer;
        const videoMatch = uri.match(/\.(mp4|mov|avi|webm)$/i);
        if (videoMatch) {
          const videoTypes: Record<string, string> = {
            mp4: 'video/mp4',
            mov: 'video/quicktime',
            avi: 'video/x-msvideo',
            webm: 'video/webm',
          };
          contentType = videoTypes[videoMatch[1].toLowerCase()] || 'video/mp4';
        } else {
          contentType = `image/${ext === 'png' ? 'png' : 'jpeg'}`;
        }
      }

      const { error } = await supabase.storage
        .from('cat_media')
        .upload(filePath, fileBody, { upsert: true, contentType });
      if (error) throw error;
      const { data: { publicUrl } } = supabase.storage.from('cat_media').getPublicUrl(filePath);
      return publicUrl;
    } catch (err) {
      console.error('Upload error:', err);
      return null;
    }
  };

  const openEdit = (cat: Cat) => {
    setEditingId(cat.id);
    setFormName(cat.name);
    setFormAge(cat.age ?? '');
    setFormBreed(cat.breed ?? '');
    setFormDescription(cat.description ?? '');
    setFormHealth(cat.health_status ?? '');
    setFormLocation(cat.location ?? '');
    setFormStatus(cat.status === 'adopted' ? 'adopted' : 'available');
    setExistingImages(cat.image_urls ?? []);
    setExistingVideos(cat.video_urls ?? []);
    setFormImages([]);
    setFormVideos([]);
    setAddModal(true);
  };

  const geocodeAddress = async (query: string): Promise<{ latitude: number; longitude: number } | null> => {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`,
        { signal: ctrl.signal, headers: { Accept: 'application/json' } }
      );
      clearTimeout(timer);
      const data = await res.json();
      if (data?.[0]?.lat && data?.[0]?.lon) {
        return { latitude: Number(data[0].lat), longitude: Number(data[0].lon) };
      }
      return null;
    } catch (_) {
      return null;
    }
  };

  const handleSaveCat = async () => {
    if (!formName.trim()) {
      Alert.alert(t('common.required'), t('shelter.nameRequired'));
      return;
    }
    setSubmitting(true);
    try {
      let imageUrls: string[] = [...existingImages];
      let videoUrls: string[] = [...existingVideos];

      if (isSupabaseConfigured) {
        for (const uri of formImages) {
          const url = await uploadMedia(uri, 'images');
          if (url) imageUrls.push(url);
        }
        for (const uri of formVideos) {
          const url = await uploadMedia(uri, 'videos');
          if (url) videoUrls.push(url);
        }
      }

      const addressText = formLocation.trim() || profile.address || null;
      let lat: number | null = null;
      let lng: number | null = null;
      if (addressText && isSupabaseConfigured) {
        const geo = await geocodeAddress(addressText);
        if (geo) {
          lat = geo.latitude;
          lng = geo.longitude;
          await supabase.from('profiles').update({ latitude: lat, longitude: lng }).eq('id', profile.id);
        }
      }
      if (lat == null || lng == null) {
        lat = profile.latitude != null ? Number(profile.latitude) : null;
        lng = profile.longitude != null ? Number(profile.longitude) : null;
      }
      if ((lat == null || lng == null) && isSupabaseConfigured) {
        const gps = await requestLocation();
        if (gps) {
          lat = gps.latitude;
          lng = gps.longitude;
          await supabase.from('profiles').update({ latitude: lat, longitude: lng }).eq('id', profile.id);
        }
      }

      if (editingId) {
        const { error } = await supabase
          .from('cats')
          .update({
            name: formName.trim(),
            age: formAge || null,
            breed: formBreed || null,
            description: formDescription || null,
            health_status: formHealth || null,
            location: formLocation || null,
            latitude: lat,
            longitude: lng,
            image_urls: imageUrls,
            video_urls: videoUrls,
            status: formStatus,
          })
          .eq('id', editingId);
        if (error) throw error;
        Alert.alert(t('common.success'), t('shelter.updated', { name: formName.trim() }));
      } else {
        const { error } = await supabase.from('cats').insert({
          shelter_id: profile.id,
          name: formName.trim(),
          age: formAge || null,
          breed: formBreed || null,
          description: formDescription || null,
          health_status: formHealth || null,
          location: addressText,
          latitude: lat,
          longitude: lng,
          image_urls: imageUrls,
          video_urls: videoUrls,
          country_code: profile.country_code,
          status: 'available',
        });
        if (error) throw error;
        if (lat == null || lng == null) {
          Alert.alert(t('common.success'), t('shelter.addedNoLocation', { name: formName.trim() }));
        } else {
          Alert.alert(t('common.success'), t('shelter.added', { name: formName.trim() }));
        }
      }
      setAddModal(false);
      resetForm();
      loadMyCats();
    } catch (err: any) {
      Alert.alert(t('common.error'), err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteCat = async (catId: string) => {
    if (!isSupabaseConfigured) return;
    try {
      const { error } = await supabase.from('cats').delete().eq('id', catId);
      if (error) throw error;
      setMyCats((prev) => prev.filter((c) => c.id !== catId));
    } catch (err: any) {
      Alert.alert('Error', err.message);
    }
  };

  const pickImages = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        quality: 0.8,
      });
      if (!result.canceled && result.assets) {
        setFormImages((prev) => [...prev, ...result.assets.map((a: any) => a.uri)]);
      }
    } catch (err) {
      console.error('Picker error:', err);
    }
  };

  const pickVideos = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['videos'],
        allowsMultipleSelection: true,
        quality: 0.8,
      });
      if (!result.canceled && result.assets) {
        setFormVideos((prev) => [...prev, ...result.assets.map((a: any) => a.uri)]);
      }
    } catch (err) {
      console.error('Picker error:', err);
    }
  };

  const resetForm = () => {
    setFormName('');
    setFormAge('');
    setFormBreed('');
    setFormDescription('');
    setFormHealth('');
    setFormLocation('');
    setFormImages([]);
    setFormVideos([]);
    setEditingId(null);
    setExistingImages([]);
    setExistingVideos([]);
    setFormStatus('available');
  };

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={Colors.primary} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.heading}>{t('shelter.myCats')}</Text>
          <Text style={styles.subheading}>
            {profile.display_name ?? ''} • {t('shelter.catsRegistered', { n: myCats.length })}
          </Text>
          <Text style={styles.sessionEmail}>{profile.email ?? ''}</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          {isSupabaseConfigured && (
            <TouchableOpacity
              style={styles.requestsBtn}
              onPress={() => {
                loadRequests();
                setShowRequests(true);
              }}
            >
              <FontAwesome name="clipboard" size={14} color={Colors.primary} />
              <Text style={styles.requestsBtnText}>{t('shelter.requests')}</Text>
              {pendingCount > 0 && (
                <View style={styles.reqBadge}>
                  <Text style={styles.reqBadgeText}>{pendingCount}</Text>
                </View>
              )}
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={styles.addButton}
            onPress={() => {
              resetForm();
              setAddModal(true);
            }}
          >
            <FontAwesome name="plus" size={16} color="#fff" />
            <Text style={styles.addButtonText}>{t('shelter.addPet')}</Text>
          </TouchableOpacity>
        </View>
      </View>

      <TouchableOpacity
        style={styles.fosterBtn}
        activeOpacity={0.85}
        onPress={() => { loadFosterHomes(); setShowFosters(true); }}
      >
        <FontAwesome name="home" size={15} color={Colors.primary} />
        <Text style={styles.fosterBtnText}>{t('shelter.fosterHomes')}</Text>
        <FontAwesome name="chevron-right" size={12} color={Colors.primary} />
      </TouchableOpacity>

      {myCats.length === 0 ? (
        <View style={styles.doneState}>
          <FontAwesome name="paw" size={54} color="#ccc" />
          <Text style={styles.doneTitle}>{t('shelter.noCats')}</Text>
          <Text style={styles.doneText}>{t('shelter.noCatsSub')}</Text>
          <TouchableOpacity
            style={styles.addButton}
            onPress={() => {
              resetForm();
              setAddModal(true);
            }}
          >
            <FontAwesome name="plus" size={16} color="#fff" />
            <Text style={styles.addButtonText}>{t('shelter.addPet')}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={myCats}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ paddingBottom: 20 }}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={styles.catCard}
              onPress={() => router.push(`/cat/${item.id}`)}
            >
              {item.image_urls && item.image_urls.length > 0 ? (
                <Image source={{ uri: item.image_urls[0] }} style={styles.catImage} />
              ) : (
                <View style={[styles.catImage, styles.catImagePlaceholder]}>
                  <FontAwesome name="paw" size={28} color="#ddd" />
                </View>
              )}
              <View style={styles.catInfo}>
                <Text style={styles.catName}>{item.name}</Text>
                <Text style={styles.catMeta}>
                  {item.age ?? t('shelter.unknown')} • {item.breed ?? t('shelter.mixed')}
                </Text>
                <View style={styles.badgeRow}>
                  <View
                    style={[
                      styles.statusBadge,
                      {
                        backgroundColor: item.status === 'available' ? '#e8fce8' : '#fce8e8',
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusText,
                        {
                          color: item.status === 'available' ? '#1fbf75' : '#ff3b30',
                        },
                      ]}
                    >
                      {item.status}
                    </Text>
                  </View>
                  <View style={styles.likesBadge}>
                    <FontAwesome name="heart" size={10} color="#ff3b30" />
                    <Text style={styles.likesBadgeText}>{item.likes}</Text>
                  </View>
                </View>
              </View>
              <TouchableOpacity style={styles.editBtn} onPress={() => openEdit(item)}>
                <FontAwesome name="pencil" size={16} color={Colors.primary} />
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.deleteBtn}
                onPress={() => {
                  Alert.alert(t('shelter.deleteTitle'), t('shelter.deleteMsg', { name: item.name }), [
                    { text: t('shelter.cancel'), style: 'cancel' },
                    { text: t('shelter.delete'), style: 'destructive', onPress: () => handleDeleteCat(item.id) },
                  ]);
                }}
              >
                <FontAwesome name="trash" size={16} color="#ff3b30" />
              </TouchableOpacity>
            </TouchableOpacity>
          )}
        />
      )}

      {/* Add / Edit Modal */}
      <Modal visible={addModal} animationType="slide" transparent>
        <View style={[styles.modalOverlay, { paddingBottom: insets.bottom }]}>
          <View style={styles.modalContent}>
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingBottom: 16 }}
              keyboardShouldPersistTaps="handled"
            >
              <Text style={styles.modalTitle}>
                {editingId ? t('shelter.editTitle') : t('shelter.addTitle')}
              </Text>

              {editingId && (
                <>
                  <Text style={styles.fieldLabel}>{t('shelter.status')}</Text>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    {(['available', 'adopted'] as const).map((s) => (
                      <TouchableOpacity
                        key={s}
                        style={[styles.statusChip, formStatus === s && styles.statusChipActive]}
                        onPress={() => setFormStatus(s)}
                      >
                        <Text
                          style={[
                            styles.statusChipText,
                            formStatus === s && styles.statusChipTextActive,
                          ]}
                        >
                          {s === 'available' ? t('shelter.available') : t('shelter.adopted')}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </>
              )}

              <Text style={styles.fieldLabel}>{t('shelter.name')}</Text>
              <TextInput
                style={styles.input}
                value={formName}
                onChangeText={setFormName}
                placeholder={t('shelter.namePh')}
              />

              <Text style={styles.fieldLabel}>{t('shelter.age')}</Text>
              <TextInput
                style={styles.input}
                value={formAge}
                onChangeText={setFormAge}
                placeholder={t('shelter.agePh')}
              />

              <Text style={styles.fieldLabel}>{t('shelter.breed')}</Text>
              <TextInput
                style={styles.input}
                value={formBreed}
                onChangeText={setFormBreed}
                placeholder={t('shelter.breedPh')}
              />

              <Text style={styles.fieldLabel}>{t('shelter.health')}</Text>
              <TextInput
                style={styles.input}
                value={formHealth}
                onChangeText={setFormHealth}
                placeholder={t('shelter.healthPh')}
              />

              <Text style={styles.fieldLabel}>{t('shelter.location')}</Text>
              <TextInput
                style={styles.input}
                value={formLocation}
                onChangeText={setFormLocation}
                placeholder={t('shelter.locationPh')}
              />

              <Text style={styles.fieldLabel}>{t('shelter.description')}</Text>
              <TextInput
                style={[styles.input, { height: 80 }]}
                value={formDescription}
                onChangeText={setFormDescription}
                placeholder={t('shelter.descriptionPh')}
                multiline
              />

              <Text style={styles.fieldLabel}>{t('shelter.photos')}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {existingImages.map((uri, i) => (
                  <View key={`e-${i}`} style={{ position: 'relative' }}>
                    <Image source={{ uri }} style={{ width: 64, height: 64, borderRadius: 8 }} />
                    <TouchableOpacity
                      style={styles.mediaRemove}
                      onPress={() => setExistingImages((prev) => prev.filter((_, j) => j !== i))}
                    >
                      <FontAwesome name="times" size={12} color="#fff" />
                    </TouchableOpacity>
                  </View>
                ))}
                {formImages.map((uri, i) => (
                  <Image key={i} source={{ uri }} style={{ width: 64, height: 64, borderRadius: 8 }} />
                ))}
                <TouchableOpacity style={styles.mediaPicker} onPress={pickImages}>
                  <FontAwesome name="image" size={20} color={Colors.primary} />
                </TouchableOpacity>
              </View>

              <Text style={styles.fieldLabel}>{t('shelter.videos')}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {existingVideos.map((uri, i) => (
                  <View
                    key={`ev-${i}`}
                    style={{
                      position: 'relative',
                      width: 64,
                      height: 64,
                      borderRadius: 8,
                      backgroundColor: '#eceff3',
                      justifyContent: 'center',
                      alignItems: 'center',
                    }}
                  >
                    <FontAwesome name="video-camera" size={20} color="#666" />
                    <TouchableOpacity
                      style={styles.mediaRemove}
                      onPress={() => setExistingVideos((prev) => prev.filter((_, j) => j !== i))}
                    >
                      <FontAwesome name="times" size={12} color="#fff" />
                    </TouchableOpacity>
                  </View>
                ))}
                {formVideos.map((uri, i) => (
                  <View
                    key={i}
                    style={{
                      width: 64,
                      height: 64,
                      borderRadius: 8,
                      backgroundColor: '#eceff3',
                      justifyContent: 'center',
                      alignItems: 'center',
                    }}
                  >
                    <FontAwesome name="video-camera" size={20} color="#666" />
                  </View>
                ))}
                <TouchableOpacity style={styles.mediaPicker} onPress={pickVideos}>
                  <FontAwesome name="video-camera" size={20} color={Colors.primary} />
                </TouchableOpacity>
              </View>
            </ScrollView>

            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => {
                  setAddModal(false);
                  resetForm();
                }}
              >
                <Text style={styles.cancelBtnText}>{t('shelter.cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.submitBtn}
                onPress={handleSaveCat}
                disabled={submitting}
              >
                <Text style={styles.submitBtnText}>
                  {submitting
                    ? t('shelter.saving')
                    : editingId
                    ? t('shelter.saveChanges')
                    : t('shelter.addPet')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Requests Modal */}
      <Modal visible={showRequests} animationType="slide" transparent>
        <View style={[styles.modalOverlay, { paddingBottom: insets.bottom }]}>
          <ScrollView
            style={styles.modalContent}
            contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
          >
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 16,
              }}
            >
              <Text style={styles.modalTitle}>{t('shelter.requestsTitle')}</Text>
              <TouchableOpacity onPress={() => setShowRequests(false)}>
                <FontAwesome name="times" size={20} color="#666" />
              </TouchableOpacity>
            </View>

            {requestsLoading ? (
              <ActivityIndicator size="small" color={Colors.primary} style={{ marginVertical: 20 }} />
            ) : requests.length === 0 ? (
              <View style={{ alignItems: 'center', paddingVertical: 40 }}>
                <FontAwesome name="inbox" size={48} color="#ccc" />
                <Text style={{ marginTop: 12, color: '#999', fontSize: 15 }}>
                  {t('shelter.noRequests')}
                </Text>
              </View>
            ) : (
              requests.map((req) => (
                <View key={req.id} style={styles.requestCard}>
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                    }}
                  >
                    <Text style={styles.requestCat}>{req.cat_name}</Text>
                    <View
                      style={[
                        styles.reqStatusBadge,
                        {
                          backgroundColor:
                            req.status === 'pending'
                              ? '#fff3cd'
                              : req.status === 'approved'
                              ? '#d4edda'
                              : '#f8d7da',
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.reqStatusText,
                          {
                            color:
                              req.status === 'pending'
                                ? '#856404'
                                : req.status === 'approved'
                                ? '#155724'
                                : '#721c24',
                          },
                        ]}
                      >
                        {req.status}
                      </Text>
                    </View>
                  </View>
                  <View style={{ marginTop: 8 }}>
                    <Text style={styles.requestUser}>{req.user_name}</Text>
                    {req.user_phone && <Text style={styles.requestPhone}>{req.user_phone}</Text>}
                  </View>
                  {req.message && <Text style={styles.requestMsg}>"{req.message}"</Text>}
                  {req.status === 'pending' && (
                    <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                      <TouchableOpacity
                        style={[styles.reqActionBtn, { backgroundColor: '#34c759' }]}
                        onPress={() => handleRequestAction(req.id, 'approved')}
                      >
                        <FontAwesome name="check" size={12} color="#fff" />
                        <Text style={styles.reqActionText}>{t('shelter.approve')}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.reqActionBtn, { backgroundColor: '#ff3b30' }]}
                        onPress={() => handleRequestAction(req.id, 'rejected')}
                      >
                        <FontAwesome name="times" size={12} color="#fff" />
                        <Text style={styles.reqActionText}>{t('shelter.reject')}</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              ))
            )}
          </ScrollView>
        </View>
      </Modal>

      {/* Foster Homes Modal */}
      <Modal visible={showFosters} animationType="slide" transparent>
        <View style={[styles.modalOverlay, { paddingBottom: insets.bottom }]}>
          <ScrollView
            style={styles.modalContent}
            contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
          >
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <Text style={styles.modalTitle}>{t('shelter.fosterHomes')}</Text>
              <TouchableOpacity onPress={() => setShowFosters(false)}>
                <FontAwesome name="times" size={20} color="#666" />
              </TouchableOpacity>
            </View>

            {fostersLoading ? (
              <ActivityIndicator size="small" color={Colors.primary} style={{ marginVertical: 20 }} />
            ) : fosterHomes.length === 0 ? (
              <View style={{ alignItems: 'center', paddingVertical: 40 }}>
                <FontAwesome name="home" size={48} color="#ccc" />
                <Text style={{ marginTop: 12, color: '#999', fontSize: 15 }}>{t('shelter.noFosterHomes')}</Text>
              </View>
            ) : (
              fosterHomes.map((h: any) => (
                <View key={h.id} style={styles.requestCard}>
                  <Text style={styles.requestCat}>{h.display_name || t('common.user')}</Text>
                  <View style={{ marginTop: 6, gap: 3 }}>
                    <Text style={styles.requestPhone}>
                      {h.address || ''}{h.address && h.country_code ? ` • ${h.country_code}` : h.country_code || ''}
                    </Text>
                    {h.phone && <Text style={styles.requestPhone}>{h.phone}</Text>}
                    <Text style={styles.requestMsg}>
                      {t(h.foster_duration === '1w' ? 'profile.foster1w' : h.foster_duration === '2w' ? 'profile.foster2w' : h.foster_duration === '1m' ? 'profile.foster1m' : 'profile.fosterFlexible')}
                      {' • '}{t('profile.fosterMaxCats')} {h.foster_max_cats ?? 1}
                    </Text>
                    {!!h.foster_notes && <Text style={styles.requestMsg}>{h.foster_notes}</Text>}
                  </View>
                </View>
              ))
            )}
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
    padding: 12,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  heading: {
    color: '#111',
    fontSize: 24,
    fontWeight: '800',
  },
  subheading: {
    color: '#666',
    fontSize: 13,
    marginTop: 2,
  },
  sessionEmail: {
    color: '#999',
    fontSize: 11,
    marginTop: 2,
  },
  addButton: {
    alignItems: 'center',
    backgroundColor: Colors.primary,
    borderRadius: 8,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  addButtonText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
  },
  doneState: {
    alignItems: 'center',
    backgroundColor: '#fff',
    borderRadius: 14,
    gap: 10,
    justifyContent: 'center',
    minHeight: 420,
    padding: 24,
  },
  doneTitle: {
    color: '#111',
    fontSize: 22,
    fontWeight: '800',
    textAlign: 'center',
  },
  doneText: {
    color: '#666',
    fontSize: 15,
    textAlign: 'center',
  },
  requestsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Colors.primary,
    backgroundColor: '#fff',
  },
  requestsBtnText: {
    color: Colors.primary,
    fontSize: 13,
    fontWeight: '700',
  },
  fosterBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: Colors.primary,
    backgroundColor: '#fff',
    marginBottom: 12,
  },
  fosterBtnText: {
    color: Colors.primary,
    fontSize: 14,
    fontWeight: '800',
  },
  reqBadge: {
    backgroundColor: Colors.primary,
    borderRadius: 10,
    paddingHorizontal: 6,
    paddingVertical: 2,
    marginLeft: 2,
  },
  reqBadgeText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '800',
  },
  catCard: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
    alignItems: 'center',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
  },
  catImage: {
    width: 60,
    height: 60,
    borderRadius: 10,
  },
  catImagePlaceholder: {
    backgroundColor: '#f0f0f0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  catInfo: {
    flex: 1,
    marginLeft: 12,
  },
  catName: {
    fontSize: 16,
    fontWeight: '700',
    color: '#111',
  },
  catMeta: {
    fontSize: 13,
    color: '#666',
    marginTop: 2,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  statusText: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'capitalize',
  },
  likesBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  likesBadgeText: {
    fontSize: 11,
    color: '#666',
  },
  editBtn: {
    padding: 8,
  },
  deleteBtn: {
    padding: 8,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    maxHeight: '90%',
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#111',
    marginBottom: 16,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#333',
    marginTop: 12,
    marginBottom: 4,
  },
  input: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 10,
    fontSize: 15,
  },
  mediaPicker: {
    width: 64,
    height: 64,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: Colors.primary,
    borderStyle: 'dashed',
    justifyContent: 'center',
    alignItems: 'center',
  },
  mediaRemove: {
    position: 'absolute',
    top: -4,
    right: -4,
    backgroundColor: 'rgba(0,0,0,0.7)',
    borderRadius: 10,
    width: 20,
    height: 20,
    justifyContent: 'center',
    alignItems: 'center',
  },
  statusChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#ddd',
    backgroundColor: '#fff',
  },
  statusChipActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  statusChipText: {
    fontSize: 13,
    color: '#666',
    fontWeight: '600',
  },
  statusChipTextActive: {
    color: '#fff',
  },
  modalFooter: {
    flexDirection: 'row',
    gap: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#e0e0e0',
    backgroundColor: '#fff',
  },
  cancelBtn: {
    flex: 1,
    padding: 14,
    borderRadius: 10,
    backgroundColor: '#f0f0f0',
    alignItems: 'center',
  },
  cancelBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#666',
  },
  submitBtn: {
    flex: 2,
    padding: 14,
    borderRadius: 10,
    backgroundColor: Colors.primary,
    alignItems: 'center',
  },
  submitBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#fff',
  },
  requestCard: {
    backgroundColor: '#f8f9fa',
    borderRadius: 10,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#eee',
  },
  requestCat: {
    fontSize: 16,
    fontWeight: '700',
    color: '#111',
  },
  requestUser: {
    fontSize: 14,
    fontWeight: '600',
    color: '#333',
  },
  requestPhone: {
    fontSize: 13,
    color: Colors.primary,
    marginTop: 2,
  },
  requestMsg: {
    fontSize: 13,
    color: '#666',
    fontStyle: 'italic',
    marginTop: 4,
  },
  reqStatusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  reqStatusText: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'capitalize',
  },
  reqActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  reqActionText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '700',
  },
});
