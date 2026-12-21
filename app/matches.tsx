import { useCallback, useState } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet, ActivityIndicator, Image, Alert,
} from 'react-native';
import { useRouter, useFocusEffect, Stack } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { FontAwesome } from '@expo/vector-icons';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { Colors } from '@/constants/Colors';
import { useI18n } from '@/i18n';
import type { Cat } from '@/types';

const PASSED_IDS_KEY = 'nyander_passed_cat_ids';

const toCat = (item: Record<string, unknown>): Cat => ({
  id: (item.id as string) ?? '',
  name: (item.name as string) ?? 'Unknown',
  age: item.age ? String(item.age) : null,
  breed: (item.breed as string) ?? null,
  description: (item.description as string) ?? null,
  location: (item.location as string) ?? null,
  latitude: (item.latitude as number) ?? null,
  longitude: (item.longitude as number) ?? null,
  health_status: (item.health_status as string) ?? null,
  image_urls: (item.image_urls as string[]) ?? [],
  video_urls: (item.video_urls as string[]) ?? [],
  temperament: (item.temperament as Record<string, number>) ?? null,
  likes: (item.likes as number) ?? 0,
  status: (item.status as Cat['status']) ?? 'available',
  shelter_id: (item.shelter_id as string) ?? '',
  country_code: (item.country_code as string) ?? null,
  created_at: (item.created_at as string) ?? new Date().toISOString(),
});

export default function MatchesScreen() {
  const router = useRouter();
  const { t } = useI18n();
  const [tab, setTab] = useState<'liked' | 'passed'>('liked');
  const [liked, setLiked] = useState<Cat[]>([]);
  const [passed, setPassed] = useState<Cat[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasSession, setHasSession] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);

  const fetchCatsByIds = async (ids: string[]): Promise<Cat[]> => {
    if (ids.length === 0 || !isSupabaseConfigured) return [];
    const { data } = await supabase.from('cats').select('*').in('id', ids);
    if (!data) return [];
    const byId = new Map((data as any[]).map((c) => [c.id, toCat(c)]));
    return ids.map((id) => byId.get(id)).filter(Boolean) as Cat[];
  };

  const load = useCallback(async () => {
    try {
      const rawPassed = await AsyncStorage.getItem(PASSED_IDS_KEY).catch(() => null);
      const passedIds: string[] = rawPassed ? JSON.parse(rawPassed) : [];

      if (!isSupabaseConfigured) {
        setHasSession(false);
        setLiked([]);
        setPassed([]);
        setLoading(false);
        return;
      }

      const { data: { session } } = await supabase.auth.getSession();
      const uid = session?.user?.id ?? null;
      setUserId(uid);
      setHasSession(!!uid);

      if (uid) {
        const { data: likeRows } = await supabase
          .from('likes')
          .select('cat_id')
          .eq('user_id', uid)
          .order('created_at', { ascending: false });
        const likedIds = (likeRows || []).map((r: any) => r.cat_id as string);
        setLiked(await fetchCatsByIds(likedIds));
      } else {
        setLiked([]);
      }

      setPassed(await fetchCatsByIds(passedIds));
    } catch (err) {
      console.error('Error loading decisions:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const undoLike = (cat: Cat) => {
    Alert.alert(t('matches.undo'), t('matches.undoLikeConfirm', { name: cat.name }), [
      { text: t('matches.cancel'), style: 'cancel' },
      {
        text: t('matches.undo'), style: 'destructive',
        onPress: async () => {
          const prev = liked;
          setLiked((rows) => rows.filter((c) => c.id !== cat.id));
          try {
            if (isSupabaseConfigured && userId) {
              await supabase.from('likes').delete().eq('cat_id', cat.id).eq('user_id', userId);
              await supabase.rpc('decrement_cat_likes', { cat_id: cat.id });
            }
          } catch (err) {
            console.error('Undo like error:', err);
            setLiked(prev);
          }
        },
      },
    ]);
  };

  const undoPass = (cat: Cat) => {
    Alert.alert(t('matches.undo'), t('matches.undoPassConfirm', { name: cat.name }), [
      { text: t('matches.cancel'), style: 'cancel' },
      {
        text: t('matches.undo'),
        onPress: async () => {
          const prev = passed;
          setPassed((rows) => rows.filter((c) => c.id !== cat.id));
          try {
            const raw = await AsyncStorage.getItem(PASSED_IDS_KEY);
            const ids: string[] = raw ? JSON.parse(raw) : [];
            await AsyncStorage.setItem(PASSED_IDS_KEY, JSON.stringify(ids.filter((id) => id !== cat.id)));
          } catch (err) {
            console.error('Undo pass error:', err);
            setPassed(prev);
          }
        },
      },
    ]);
  };

  const data = tab === 'liked' ? liked : passed;

  const renderItem = ({ item }: { item: Cat }) => (
    <View style={styles.card}>
      <TouchableOpacity style={styles.cardMain} activeOpacity={0.85} onPress={() => router.push(`/cat/${item.id}`)}>
        {item.image_urls?.[0] ? (
          <Image source={{ uri: item.image_urls[0] }} style={styles.thumb} />
        ) : (
          <View style={[styles.thumb, styles.thumbPlaceholder]}>
            <FontAwesome name="paw" size={24} color="#ccc" />
          </View>
        )}
        <View style={{ flex: 1 }}>
          <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
          <Text style={styles.meta} numberOfLines={1}>
            {item.age ?? t('cats.ageUnknown')} • {item.breed ?? t('cats.mixedBreed')}
          </Text>
          {!!item.location && <Text style={styles.meta} numberOfLines={1}>{item.location}</Text>}
        </View>
      </TouchableOpacity>
      <TouchableOpacity
        style={styles.undoBtn}
        activeOpacity={0.85}
        onPress={() => (tab === 'liked' ? undoLike(item) : undoPass(item))}
      >
        <FontAwesome name="undo" size={14} color={Colors.primary} />
        <Text style={styles.undoText}>{t('matches.undo')}</Text>
      </TouchableOpacity>
    </View>
  );

  if (loading) {
    return <View style={styles.centered}><ActivityIndicator size="large" color={Colors.primary} /></View>;
  }

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: t('matches.title'), headerTintColor: Colors.primary }} />

      <View style={styles.segmentRow}>
        <TouchableOpacity
          style={[styles.segmentBtn, tab === 'liked' && styles.segmentBtnActive]}
          onPress={() => setTab('liked')}
        >
          <FontAwesome name="heart" size={13} color={tab === 'liked' ? '#fff' : Colors.primary} />
          <Text style={[styles.segmentText, tab === 'liked' && styles.segmentTextActive]}>
            {t('matches.likedTab')} ({liked.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.segmentBtn, tab === 'passed' && styles.segmentBtnActive]}
          onPress={() => setTab('passed')}
        >
          <FontAwesome name="times" size={13} color={tab === 'passed' ? '#fff' : Colors.primary} />
          <Text style={[styles.segmentText, tab === 'passed' && styles.segmentTextActive]}>
            {t('matches.passedTab')} ({passed.length})
          </Text>
        </TouchableOpacity>
      </View>

      {isSupabaseConfigured && !hasSession ? (
        <View style={styles.centered}>
          <Text style={styles.emptyText}>{t('matches.signInNeeded')}</Text>
          <TouchableOpacity style={styles.cta} onPress={() => router.push('/login')}>
            <Text style={styles.ctaText}>{t('index.signIn')}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={data}
          keyExtractor={(c) => c.id}
          contentContainerStyle={{ padding: 12, gap: 12, paddingBottom: 32 }}
          renderItem={renderItem}
          ListEmptyComponent={
            <View style={styles.centered}>
              <FontAwesome name={tab === 'liked' ? 'heart-o' : 'times-circle-o'} size={48} color={Colors.lightGray} />
              <Text style={styles.emptyText}>{tab === 'liked' ? t('matches.emptyLiked') : t('matches.emptyPassed')}</Text>
            </View>
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12, padding: 40 },
  segmentRow: { flexDirection: 'row', gap: 8, padding: 12 },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: Colors.borderSoft,
  },
  segmentBtnActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  segmentText: { fontSize: 13, fontWeight: '700', color: Colors.primary },
  segmentTextActive: { color: '#fff' },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#fff',
    padding: 12,
    borderRadius: 20,
    elevation: 3,
    shadowColor: '#1B1713',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.06,
    shadowRadius: 16,
  },
  cardMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  thumb: { width: 56, height: 56, borderRadius: 14 },
  thumbPlaceholder: { backgroundColor: '#eee', justifyContent: 'center', alignItems: 'center' },
  name: { fontSize: 16, fontWeight: '700', color: Colors.ink },
  meta: { fontSize: 12, color: Colors.gray, marginTop: 2 },
  undoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: Colors.primary,
  },
  undoText: { fontSize: 12, fontWeight: '700', color: Colors.primary },
  emptyText: { fontSize: 14, color: Colors.gray, textAlign: 'center' },
  cta: { backgroundColor: Colors.primary, paddingHorizontal: 24, paddingVertical: 12, borderRadius: 999, marginTop: 8 },
  ctaText: { color: '#fff', fontWeight: '700', fontSize: 15 },
});
