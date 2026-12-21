import { useEffect, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet, ActivityIndicator, Image, RefreshControl } from 'react-native';
import { useRouter, Stack } from 'expo-router';
import { FontAwesome } from '@expo/vector-icons';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { haversineDistance, requestLocation } from '@/lib/location';
import StaticMap from '@/components/StaticMap';
import { Colors } from '@/constants/Colors';
import { useI18n } from '@/i18n';
import type { Cat } from '@/types';

type CrossedItem = {
  key: string;
  catId: string;
  name: string;
  breed: string | null;
  image: string | null;
  distanceM: number;
  latitude: number | null;
  longitude: number | null;
  seenAt: string | null;
};

export default function CrossedPathsScreen() {
  const router = useRouter();
  const { t } = useI18n();
  const [items, setItems] = useState<CrossedItem[]>([]);
  const [myPos, setMyPos] = useState<{ latitude: number; longitude: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const seenLabel = (seenAt: string | null) => {
    if (!seenAt) return null;
    const mins = Math.max(0, Math.floor((Date.now() - new Date(seenAt).getTime()) / 60000));
    if (mins < 1) return t('crossed.justNow');
    if (mins < 60) return t('crossed.minutesAgo', { n: mins });
    return t('crossed.hoursAgo', { n: Math.floor(mins / 60) });
  };

  const load = async (isRefresh = false) => {
    try {
      if (isRefresh) setRefreshing(true);
      let loc = await requestLocation();
      let countryFilter: string | null = null;
      let userId: string | null = null;

      if (isSupabaseConfigured) {
        const { data: { session } } = await supabase.auth.getSession();
        userId = session?.user?.id ?? null;
        if (session?.user) {
          const { data: p } = await supabase
            .from('profiles')
            .select('latitude,longitude,country_code')
            .eq('id', session.user.id)
            .maybeSingle();
          if (!loc && p?.latitude && p?.longitude) {
            loc = { latitude: Number(p.latitude), longitude: Number(p.longitude) };
          }
          if (p?.country_code) countryFilter = p.country_code;
        }
      }

      setMyPos(loc);
      if (!isSupabaseConfigured) return;

      let nearby: CrossedItem[] = [];
      if (loc) {
        let query = supabase.from('cats').select('*').eq('status', 'available');
        if (countryFilter) query = query.eq('country_code', countryFilter);
        const { data } = await query.range(0, 99);
        const all = (data || []) as any[];
        nearby = all
          .map((c) => ({
            key: c.id,
            catId: c.id,
            name: c.name,
            breed: c.breed ?? null,
            image: c.image_urls?.[0] ?? null,
            distanceM: c.latitude && c.longitude
              ? Math.round(haversineDistance(loc!.latitude, loc!.longitude, Number(c.latitude), Number(c.longitude)) * 1000)
              : Infinity,
            latitude: c.latitude != null ? Number(c.latitude) : null,
            longitude: c.longitude != null ? Number(c.longitude) : null,
            seenAt: null,
          }))
          .filter((c) => c.distanceM < 1000)
          .sort((a, b) => a.distanceM - b.distanceM);

        // Record sightings (dedupe: skip cats seen in the last 30 min)
        if (userId && nearby.length > 0) {
          try {
            const since = new Date(Date.now() - 30 * 60000).toISOString();
            const { data: recent } = await supabase
              .from('cat_sightings')
              .select('cat_id')
              .eq('user_id', userId)
              .gte('seen_at', since);
            const seenRecently = new Set((recent || []).map((r: any) => r.cat_id));
            const rows = nearby
              .filter((c) => !seenRecently.has(c.catId))
              .map((c) => ({
                user_id: userId,
                cat_id: c.catId,
                distance_m: c.distanceM,
                latitude: loc!.latitude,
                longitude: loc!.longitude,
              }));
            if (rows.length > 0) await supabase.from('cat_sightings').insert(rows);
          } catch (_) {
            // Sightings are best-effort; nearby list still works without the table.
          }
        }
      }

      // Latest sighting per cat (today's timeline), if signed in
      let sighted: CrossedItem[] = [];
      if (userId) {
        try {
          const startOfDay = new Date();
          startOfDay.setHours(0, 0, 0, 0);
          const { data: rows } = await supabase
            .from('cat_sightings')
            .select('*')
            .eq('user_id', userId)
            .gte('seen_at', startOfDay.toISOString())
            .order('seen_at', { ascending: false })
            .limit(100);
          if (rows && rows.length > 0) {
            const latestByCat = new Map<string, any>();
            for (const r of rows as any[]) {
              if (!latestByCat.has(r.cat_id)) latestByCat.set(r.cat_id, r);
            }
            sighted = await Promise.all(
              Array.from(latestByCat.values()).map(async (r: any) => {
                const { data: cat } = await supabase
                  .from('cats')
                  .select('name,breed,image_urls,latitude,longitude')
                  .eq('id', r.cat_id)
                  .maybeSingle();
                return {
                  key: r.id,
                  catId: r.cat_id,
                  name: (cat as any)?.name ?? t('common.unknownCat'),
                  breed: (cat as any)?.breed ?? null,
                  image: (cat as any)?.image_urls?.[0] ?? null,
                  distanceM: Number(r.distance_m) || 0,
                  latitude: (cat as any)?.latitude != null ? Number((cat as any).latitude) : r.latitude,
                  longitude: (cat as any)?.longitude != null ? Number((cat as any).longitude) : r.longitude,
                  seenAt: r.seen_at,
                } as CrossedItem;
              })
            );
            sighted.sort((a, b) => new Date(b.seenAt!).getTime() - new Date(a.seenAt!).getTime());
          }
        } catch (_) {}
      }

      setItems(sighted.length > 0 ? sighted : nearby);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => { load(); }, []);

  if (loading) return <View style={styles.centered}><ActivityIndicator size="large" color={Colors.primary} /></View>;

  const markers = items.filter((c) => c.latitude != null && c.longitude != null);

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: t('crossed.title'), headerTintColor: Colors.primary }} />
      {myPos ? (
        <StaticMap
          latitude={myPos.latitude}
          longitude={myPos.longitude}
          height={180}
          zoom={14}
          markers={[
            { latitude: myPos.latitude, longitude: myPos.longitude, color: 'blue' },
            ...markers.map((c) => ({ latitude: c.latitude!, longitude: c.longitude!, color: 'red' })),
          ]}
        />
      ) : (
        <View style={[styles.mapPlaceholder, { height: 180 }]}>
          <FontAwesome name="map" size={32} color={Colors.gray} />
          <Text style={styles.mapPlaceholderText}>{t('crossed.enableLocation')}</Text>
        </View>
      )}
      <View style={styles.header}>
        <FontAwesome name="map-marker" size={18} color={Colors.primary} />
        <Text style={styles.headerText}>{items.length === 0 ? t('crossed.none') : t('crossed.some', { n: items.length })}</Text>
      </View>
      <FlatList
        data={items}
        keyExtractor={(c) => c.key}
        contentContainerStyle={{ padding: 12, gap: 12 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} />}
        renderItem={({ item }) => {
          const when = seenLabel(item.seenAt);
          return (
            <TouchableOpacity style={styles.card} activeOpacity={0.85} onPress={() => router.push(`/cat/${item.catId}`)}>
              {item.image ? (
                <Image source={{ uri: item.image }} style={styles.thumb} />
              ) : (
                <View style={[styles.thumb, styles.thumbPlaceholder]}>
                  <FontAwesome name="paw" size={24} color="#ccc" />
                </View>
              )}
              <View style={{ flex: 1 }}>
                <Text style={styles.name}>{item.name}</Text>
                <Text style={styles.meta}>
                  {item.breed || t('cats.mixedBreed')} • {item.distanceM}m{when ? ` • ${when}` : ''}
                </Text>
              </View>
              <FontAwesome name="chevron-right" size={14} color={Colors.gray} />
            </TouchableOpacity>
          );
        }}
        ListEmptyComponent={<View style={styles.centered}><FontAwesome name="paw" size={48} color={Colors.lightGray} /><Text style={styles.empty}>{t('crossed.walkAround')}</Text></View>}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12, padding: 40 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, backgroundColor: '#eef2ff' },
  headerText: { fontSize: 13, fontWeight: '700', color: Colors.primary, flex: 1 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    padding: 12,
    borderRadius: 20,
    gap: 12,
    elevation: 3,
    shadowColor: '#1B1713',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.06,
    shadowRadius: 16,
  },
  thumb: { width: 56, height: 56, borderRadius: 14 },
  thumbPlaceholder: { backgroundColor: '#eee', justifyContent: 'center', alignItems: 'center' },
  name: { fontSize: 16, fontWeight: '700', color: Colors.ink },
  meta: { fontSize: 12, color: Colors.gray, marginTop: 2 },
  empty: { fontSize: 14, color: Colors.gray, textAlign: 'center', marginTop: 12 },
  mapPlaceholder: { backgroundColor: '#e9ecef', justifyContent: 'center', alignItems: 'center', gap: 8, borderRadius: 20, margin: 12 },
  mapPlaceholderText: { fontSize: 13, color: Colors.gray },
});
