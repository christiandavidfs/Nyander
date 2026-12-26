import { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  Image,
  FlatList,
  StyleSheet,
  Dimensions,
  TouchableOpacity,
  ScrollView,
  Alert,
  ActivityIndicator,
  Share,
} from 'react-native';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { Platform } from 'react-native';
import { FontAwesome } from '@expo/vector-icons';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { mockCats } from '@/data/mockCats';
import { toCat } from '@/utils/cat';
import { Colors } from '@/constants/Colors';
import type { Cat } from '@/types';
import DonateButton from '@/components/DonateButton';
import SponsorButton from '@/components/SponsorButton';
import VideoPlayer from '@/components/VideoPlayer';
import { useI18n } from '@/i18n';
import { catShareLink } from '@/lib/links';
import * as Clipboard from 'expo-clipboard';
import QRCode from 'react-native-qrcode-svg';

const { width } = Dimensions.get('window');

export default function CatDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [cat, setCat] = useState<Cat | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeMedia, setActiveMedia] = useState(0);
  const [isOwner, setIsOwner] = useState(false);
  const [existingRequestStatus, setExistingRequestStatus] = useState<'pending' | 'approved' | 'rejected' | null>(null);
  const { t } = useI18n();
  const shareLink = id ? catShareLink(String(id)) : '';

  const mediaItems = useMemo(() => {
    if (!cat) return [];
    const items: { uri: string; type: 'image' | 'video' }[] = [];
    for (const url of cat.image_urls ?? []) {
      items.push({ uri: url, type: 'image' });
    }
    for (const url of cat.video_urls ?? []) {
      items.push({ uri: url, type: 'video' });
    }
    return items;
  }, [cat]);

  useEffect(() => {
    if (!id) return;

    if (!isSupabaseConfigured) {
      const found = mockCats.find((c) => c.id === id);
      if (found) setCat(toCat(found as unknown as Record<string, unknown>));
      setLoading(false);
      return;
    }

    supabase
      .from('cats')
      .select('*')
      .eq('id', id)
      .maybeSingle()
      .then(async ({ data, error }) => {
        if (error) {
          console.error('Error fetching cat:', error);
        } else if (data) {
          setCat(toCat(data));
          try {
            const { data: { session } } = await supabase.auth.getSession();
            setIsOwner(!!session?.user && session.user.id === (data as any).shelter_id);
            if (session?.user) {
              const { data: req } = await supabase
                .from('adoption_requests')
                .select('status')
                .eq('cat_id', id)
                .eq('user_id', session.user.id)
                .maybeSingle();
              if (req?.status) {
                setExistingRequestStatus(req.status as 'pending' | 'approved' | 'rejected');
              }
            }
          } catch (_) {}
        }
        setLoading(false);
      });
  }, [id]);

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={Colors.primary} />
      </View>
    );
  }

  if (!cat) {
    return (
      <View style={styles.centered}>
        <FontAwesome name="paw" size={64} color={Colors.lightGray} />
        <Text style={{ marginTop: 12, color: Colors.gray }}>{t('catDetail.notFound')}</Text>
      </View>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: cat.name, headerTintColor: Colors.primary }} />
      <ScrollView style={styles.container} bounces={false}>
        {/* Media gallery (images + videos) */}
        <View style={styles.galleryContainer}>
          {mediaItems.length > 0 ? (
            <>
              <FlatList
                data={mediaItems}
                horizontal
                pagingEnabled
                showsHorizontalScrollIndicator={false}
                onMomentumScrollEnd={(e) => {
                  const idx = Math.round(e.nativeEvent.contentOffset.x / width);
                  setActiveMedia(idx);
                }}
                renderItem={({ item }) =>
                  item.type === 'video' ? (
                    <VideoPlayer uri={item.uri} style={styles.galleryImage} />
                  ) : (
                    <Image source={{ uri: item.uri }} style={styles.galleryImage} />
                  )
                }
                keyExtractor={(_, i) => String(i)}
              />
              {mediaItems.length > 1 && (
                <View style={styles.dots}>
                  {mediaItems.map((_, i) => (
                    <View
                      key={i}
                      style={[styles.dot, i === activeMedia && styles.dotActive]}
                    />
                  ))}
                </View>
              )}
            </>
          ) : (
            <View style={styles.placeholderImage}>
              <FontAwesome name="paw" size={64} color="#ddd" />
            </View>
          )}

          {/* Status badge */}
          {cat.status !== 'available' && (
            <View style={styles.statusBadge}>
              <Text style={styles.statusText}>{cat.status.toUpperCase()}</Text>
            </View>
          )}
        </View>

        {/* Info section */}
        <View style={styles.section}>
          <Text style={styles.name}>{cat.name}</Text>
          <Text style={styles.meta}>
            {cat.age ?? t('catDetail.ageUnknown')} • {cat.breed ?? t('catDetail.mixedBreed')}
          </Text>

          <View style={styles.infoRow}>
            <FontAwesome name="map-marker" size={14} color={Colors.gray} />
            <Text style={styles.infoText}>{cat.location ?? t('catDetail.locationUnknown')}</Text>
          </View>

          {cat.health_status && (
            <View style={styles.healthBadge}>
              <FontAwesome name="medkit" size={12} color="#0066ff" />
              <Text style={styles.healthText}>{cat.health_status}</Text>
            </View>
          )}

          <View style={styles.likesRow}>
            <FontAwesome name="heart" size={16} color="#ff3b30" />
            <Text style={styles.likesText}>{t('catDetail.peopleInterested', { n: cat.likes })}</Text>
          </View>
          {cat.temperament && Object.keys(cat.temperament).length > 0 && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
              {Object.entries(cat.temperament).map(([trait, score]) => (
                <View key={trait} style={{ backgroundColor: '#eef2ff', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 }}>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: Colors.primary }}>{trait} {score}/5</Text>
                </View>
              ))}
            </View>
          )}
        </View>

        {/* Description */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('catDetail.about', { name: cat.name })}</Text>
          <Text style={styles.description}>{cat.description ?? t('catDetail.noDescription')}</Text>
        </View>

        {/* Actions */}
        {cat.status === 'available' && !isOwner && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>{t('catDetail.support', { name: cat.name })}</Text>
            <View style={styles.buttonRow}>
              <DonateButton catId={cat.id} catName={cat.name} shelterId={cat.shelter_id} />
              <SponsorButton catId={cat.id} catName={cat.name} shelterId={cat.shelter_id} />
            </View>
          </View>
        )}

        {isOwner && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>{t('catDetail.ownListing')}</Text>
            <TouchableOpacity style={styles.contactButton} onPress={() => router.push('/cats')}>
              <FontAwesome name="pencil" size={16} color={Colors.primary} />
              <Text style={styles.contactButtonText}>{t('catDetail.manageCta')}</Text>
            </TouchableOpacity>
          </View>
        )}

        {(cat.status === 'available' || isOwner) && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>{t('catDetail.shareTitle')}</Text>
            <View style={styles.qrWrap}>
              <QRCode value={shareLink} size={168} backgroundColor="#fff" color={Colors.ink} />
              <Text style={styles.qrLink} numberOfLines={1}>{shareLink}</Text>
            </View>
            <View style={styles.shareRow}>
              <TouchableOpacity
                style={[styles.shareBtn, styles.shareBtnPrimary]}
                activeOpacity={0.85}
                onPress={async () => {
                  try {
                    if (Platform.OS === 'web') {
                      const nav: any = typeof navigator !== 'undefined' ? navigator : null;
                      if (nav?.share) {
                        await nav.share({ title: cat.name, text: shareLink, url: shareLink });
                      } else {
                        await Clipboard.setStringAsync(shareLink);
                        Alert.alert(t('catDetail.linkCopied'), shareLink);
                      }
                    } else {
                      await Share.share({ title: cat.name, message: shareLink, url: shareLink });
                    }
                  } catch (e: any) {
                    const msg = String(e?.message || '');
                    if (msg.includes('cancel') || msg.includes('Abort')) return;
                    try {
                      await Clipboard.setStringAsync(shareLink);
                      Alert.alert(t('catDetail.linkCopied'), shareLink);
                    } catch (_) {
                      Alert.alert(t('catDetail.shareLink'), shareLink);
                    }
                  }
                }}
              >
                <FontAwesome name="share-alt" size={15} color="#fff" />
                <Text style={styles.shareBtnTextPrimary}>{t('catDetail.share')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.shareBtn}
                activeOpacity={0.85}
                onPress={async () => {
                  try {
                    await Clipboard.setStringAsync(shareLink);
                    Alert.alert(t('catDetail.linkCopied'), shareLink);
                  } catch (_) {
                    Alert.alert(t('catDetail.shareLink'), shareLink);
                  }
                }}
              >
                <FontAwesome name="copy" size={15} color={Colors.primary} />
                <Text style={styles.shareBtnText}>{t('catDetail.copyLink')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Adoption request */}
        {cat.status === 'available' && !isOwner && (
          <View style={styles.section}>
            <View style={{ gap: 10 }}>
              {existingRequestStatus ? (
                <View
                  style={[
                    styles.adoptStatusBanner,
                    {
                      backgroundColor:
                        existingRequestStatus === 'approved'
                          ? '#d4edda'
                          : existingRequestStatus === 'rejected'
                          ? '#f8d7da'
                          : '#fff3cd',
                    },
                  ]}
                >
                  <FontAwesome
                    name={
                      existingRequestStatus === 'approved'
                        ? 'check-circle'
                        : existingRequestStatus === 'rejected'
                        ? 'times-circle'
                        : 'clock-o'
                    }
                    size={16}
                    color={
                      existingRequestStatus === 'approved'
                        ? '#155724'
                        : existingRequestStatus === 'rejected'
                        ? '#721c24'
                        : '#856404'
                    }
                  />
                  <Text
                    style={[
                      styles.adoptStatusText,
                      {
                        color:
                          existingRequestStatus === 'approved'
                            ? '#155724'
                            : existingRequestStatus === 'rejected'
                            ? '#721c24'
                            : '#856404',
                      },
                    ]}
                  >
                    {existingRequestStatus === 'approved'
                      ? t('catDetail.requestStatusApproved')
                      : existingRequestStatus === 'rejected'
                      ? t('catDetail.requestStatusRejected')
                      : t('catDetail.requestStatusPending')}
                  </Text>
                </View>
              ) : (
                <TouchableOpacity
                  style={styles.adoptButton}
                  onPress={async () => {
                    const { data: { session } } = await supabase.auth.getSession();
                    if (!session) {
                      Alert.alert(t('catDetail.signInRequired'), t('catDetail.signInToAdopt'));
                      router.push('/login');
                      return;
                    }
                    const { error } = await supabase.from('adoption_requests').insert({
                      cat_id: cat.id,
                      user_id: session.user.id,
                      shelter_id: cat.shelter_id,
                      status: 'pending',
                    });
                    if (error) {
                      Alert.alert('Error', error.message);
                    } else {
                      setExistingRequestStatus('pending');
                      Alert.alert(t('common.success'), t('catDetail.requestSent'));
                    }
                  }}
                >
                  <FontAwesome name="handshake-o" size={18} color="#fff" />
                  <Text style={styles.adoptButtonText}>{t('catDetail.requestAdoption')}</Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={styles.contactButton}
                onPress={async () => {
                  const { data: { session } } = await supabase.auth.getSession();
                  if (!session) {
                    Alert.alert(t('catDetail.signInRequired'), t('catDetail.signInToContact'));
                    router.push('/login');
                    return;
                  }
                  if (session.user.id === cat.shelter_id) {
                    Alert.alert(t('common.cat'), t('catDetail.yourCat'));
                    return;
                  }

                  const { data: existing } = await supabase
                    .from('conversations')
                    .select('id')
                    .eq('cat_id', cat.id)
                    .eq('adopter_id', session.user.id)
                    .eq('shelter_id', cat.shelter_id)
                    .maybeSingle();

                  if (existing) {
                    router.push(`/messages/${existing.id}`);
                    return;
                  }

                  const { data: newConv, error } = await supabase
                    .from('conversations')
                    .insert({
                      cat_id: cat.id,
                      adopter_id: session.user.id,
                      shelter_id: cat.shelter_id,
                    })
                    .select('id')
                    .single();

                  if (error) {
                    Alert.alert('Error', error.message);
                  } else if (newConv) {
                    router.push(`/messages/${newConv.id}`);
                  }
                }}
              >
                <FontAwesome name="envelope" size={18} color={Colors.primary} />
                <Text style={styles.contactButtonText}>{t('catDetail.contactShelter')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        <View style={{ height: 40 }} />
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: Colors.background,
  },
  galleryContainer: {
    position: 'relative',
  },
  galleryImage: {
    width,
    height: width * 0.85,
    backgroundColor: '#eceff3',
  },
  placeholderImage: {
    width,
    height: width * 0.85,
    backgroundColor: '#eceff3',
    justifyContent: 'center',
    alignItems: 'center',
  },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    position: 'absolute',
    bottom: 6,
    left: 0,
    right: 0,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.5)',
  },
  dotActive: {
    backgroundColor: '#fff',
    width: 20,
  },
  statusBadge: {
    position: 'absolute',
    top: 16,
    right: 16,
    backgroundColor: 'rgba(0,0,0,0.6)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  statusText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '800',
  },
  section: {
    backgroundColor: '#fff',
    padding: 20,
    marginHorizontal: 14,
    marginBottom: 12,
    borderRadius: 24,
    elevation: 3,
    shadowColor: '#1B1713',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.06,
    shadowRadius: 16,
  },
  name: {
    fontSize: 30,
    fontWeight: '800',
    color: Colors.ink,
  },
  meta: {
    fontSize: 15,
    color: Colors.gray,
    marginTop: 4,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
  },
  infoText: {
    fontSize: 14,
    color: Colors.gray,
    flex: 1,
  },
  healthBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
    backgroundColor: '#e8f4ff',
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  healthText: {
    color: '#0066ff',
    fontSize: 13,
    fontWeight: '700',
  },
  likesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 12,
  },
  likesText: {
    color: '#9b1d1d',
    fontSize: 13,
    fontWeight: '700',
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 10,
    color: Colors.ink,
  },
  description: {
    fontSize: 15,
    lineHeight: 24,
    color: '#3D362F',
  },
  buttonRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  qrWrap: {
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
  },
  qrLink: {
    fontSize: 12,
    color: Colors.gray,
  },
  shareRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  shareBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: Colors.primary,
    backgroundColor: '#fff',
  },
  shareBtnPrimary: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  shareBtnText: {
    color: Colors.primary,
    fontSize: 14,
    fontWeight: '800',
  },
  shareBtnTextPrimary: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '800',
  },
  contactButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#fff',
    paddingVertical: 14,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: Colors.primary,
  },
  contactButtonText: {
    color: Colors.primary,
    fontSize: 16,
    fontWeight: '800',
  },
  adoptButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.primary,
    paddingVertical: 14,
    borderRadius: 999,
  },
  adoptButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '800',
  },
  adoptStatusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 12,
  },
  adoptStatusText: {
    fontSize: 15,
    fontWeight: '800',
  },
});
