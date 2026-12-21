import { Animated, Dimensions, Image, PanResponder, Pressable, StyleSheet, Text, TouchableOpacity, View, FlatList, Alert, TextInput, Platform, useWindowDimensions } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { FontAwesome } from '@expo/vector-icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { mockCats } from '@/data/mockCats';
import { toCat } from '@/utils/cat';
import type { Cat, UserProfile } from '@/types';
import DonateButton from '@/components/DonateButton';
import SponsorButton from '@/components/SponsorButton';
import ShelterDashboard from '@/components/shelter/ShelterDashboard';
import { Colors } from '@/constants/Colors';
import { haversineDistance, requestLocation } from '@/lib/location';
import StaticMap from '@/components/StaticMap';
import { useI18n } from '@/i18n';

const PASSED_IDS_KEY = 'nyander_passed_cat_ids';

const { width } = Dimensions.get('window');
const swipeThreshold = Math.min(width * 0.25, 120);
const flyAwayDistance = width + 160;

const distanceLabel = (km: number | null | undefined, t: (k: string, p?: any) => string): string => {
  if (km == null) return t('cats.distanceUnknown');
  if (km < 1) return t('cats.lessThan1km');
  if (km === 1) return t('cats.kmAway', { n: 1 });
  return t('cats.kmAway', { n: Math.round(km) });
};

export default function CatDeckScreen() {
  const router = useRouter();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const { height: winH } = useWindowDimensions();
  const compact = winH < 700;
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [session, setSession] = useState<any>(null);
  const [cats, setCats] = useState<Cat[]>([]);
  const [likedIds, setLikedIds] = useState(new Set<string>());
  const [passedIds, setPassedIds] = useState(new Set<string>());
  const [lastDecision, setLastDecision] = useState<{ catId: string; shelterId: string; decision: 'like' | 'pass' } | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const pan = useRef(new Animated.ValueXY()).current;

  const [maxDistance, setMaxDistance] = useState(50);
  const [showMap, setShowMap] = useState(false);
  const [myLat, setMyLat] = useState<number | null>(null);
  const [myLng, setMyLng] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [temperamentFilter, setTemperamentFilter] = useState<string | null>(null);

  const filteredCats = cats.filter((c: Cat) => {
    // distance — compute on the fly if not yet calculated (e.g. profile location was null at fetch)
    let dist: number | null | undefined = c.distance_km;
    if ((dist == null || dist === undefined) && myLat != null && myLng != null && c.latitude != null && c.longitude != null) {
      dist = haversineDistance(myLat, myLng, Number(c.latitude), Number(c.longitude));
    }
    if (dist != null && dist > maxDistance) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      if (!c.name.toLowerCase().includes(q) && !(c.breed || '').toLowerCase().includes(q) && !(c.description || '').toLowerCase().includes(q)) return false;
    }
    if (temperamentFilter && (!c.temperament || !c.temperament[temperamentFilter])) return false;
    return true;
  });

  useEffect(() => {
    setCurrentIndex(0);
  }, [filteredCats.length]);

  const currentCat = filteredCats[currentIndex];
  const nextCat = filteredCats[currentIndex + 1];

  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      if (!isSupabaseConfigured) {
        if (!cancelled) setCats(mockCats.map(toCat));
        if (!cancelled) setLoading(false);
        return;
      }

      const { data: { session: s } } = await supabase.auth.getSession();
      if (cancelled) return;
      setSession(s);

      let lat: number | null = null;
      let lng: number | null = null;
      let myCountry: string | null = null;

      if (s?.user) {
        const { data: p } = await supabase.from('profiles').select('*').eq('id', s.user.id).single();
        if (!cancelled) setProfile(p);
        if (p?.latitude && p?.longitude) {
          lat = Number(p.latitude);
          lng = Number(p.longitude);
        }
        myCountry = p?.country_code ?? null;
      }

      if (!lat || !lng) {
        const loc = await requestLocation();
        if (loc) {
          lat = loc.latitude;
          lng = loc.longitude;
          if (s?.user && isSupabaseConfigured) {
            await supabase.from('profiles').update({ latitude: lat, longitude: lng }).eq('id', s.user.id);
          }
        }
      }

      if (!cancelled) { setMyLat(lat); setMyLng(lng); if (lat && lng && winH >= 700) setShowMap(true); }

      let catQuery: any = supabase.from('cats').select('*').eq('status', 'available');
      if (myCountry) catQuery = catQuery.eq('country_code', myCountry);
      catQuery = catQuery.order('created_at', { ascending: false }).range(0, 49);
      const { data, error } = await catQuery;
      if (cancelled) return;

      if (error) {
        console.error('Error fetching cats:', error);
        setCats([]);
      } else {
        let allCats = data && data.length > 0 ? data.map(toCat) : [];

        // Exclude already-swiped cats
        const swipedIds = new Set<string>();
        if (s?.user && isSupabaseConfigured) {
          const { data: likes } = await supabase
            .from('likes')
            .select('cat_id')
            .eq('user_id', s.user.id);
          likes?.forEach((l) => swipedIds.add(l.cat_id));
        }
        try {
          const passed = await AsyncStorage.getItem(PASSED_IDS_KEY);
          if (passed) {
            JSON.parse(passed).forEach((id: string) => swipedIds.add(id));
          }
        } catch (_) {}

        allCats = allCats.filter((c: Cat) => !swipedIds.has(c.id));

        if (lat && lng) {
          allCats = allCats.map((c: Cat) => ({
            ...c,
            distance_km: c.latitude && c.longitude
              ? haversineDistance(lat, lng, Number(c.latitude), Number(c.longitude))
              : null,
          }));
          allCats.sort((a: Cat, b: Cat) => (a.distance_km ?? Infinity) - (b.distance_km ?? Infinity));
        }
        setCats(allCats);
      }
      setLoading(false);
    };

    init();

    return () => { cancelled = true; };
  }, []);

  // Role can change out-of-band (e.g. upgraded to shelter in another session):
  // refresh profile every time the screen gains focus so deck/dashboard switch.
  useFocusEffect(
    useCallback(() => {
      let active = true;
      (async () => {
        if (!isSupabaseConfigured) return;
        try {
          const { data: { session: s } } = await supabase.auth.getSession();
          if (!s?.user || !active) return;
          const { data: p } = await supabase.from('profiles').select('*').eq('id', s.user.id).maybeSingle();
          if (active && p) {
            setProfile(p as UserProfile);
            setSession(s);
          }
        } catch (_) {}
      })();
      return () => { active = false; };
    }, [])
  );

  useEffect(() => {
    setCurrentIndex(0);
    pan.setValue({ x: 0, y: 0 });
    setExpanded(false);
  }, [pan]);

  useEffect(() => {
    pan.setValue({ x: 0, y: 0 });
    setExpanded(false);
  }, [currentIndex, pan]);

  const rotate = pan.x.interpolate({
    inputRange: [-width / 2, 0, width / 2],
    outputRange: ['-10deg', '0deg', '10deg'],
    extrapolate: 'clamp',
  });

  const likeOpacity = pan.x.interpolate({
    inputRange: [0, swipeThreshold],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  const passOpacity = pan.x.interpolate({
    inputRange: [-swipeThreshold, 0],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  });

  const animatedCardStyle = {
    transform: [{ translateX: pan.x }, { translateY: pan.y }, { rotate }],
  };

  const updateLike = async (catId: string, shelterId?: string) => {
    setCats((current) =>
      current.map((item) =>
        item.id === catId ? { ...item, likes: (item.likes ?? 0) + 1 } : item
      ),
    );

    if (!isSupabaseConfigured || catId.startsWith('demo-')) return;

    try {
      const { error } = await supabase.rpc('increment_cat_likes', { cat_id: catId });
      if (error) {
        console.error('Error liking cat:', error);
        setCats((current) =>
          current.map((item) =>
            item.id === catId ? { ...item, likes: (item.likes ?? 1) - 1 } : item
          ),
        );
      } else if (shelterId) {
        try { await supabase.rpc('increment_shelter_earnings', { shelter_id: shelterId, amount: 5 }); } catch (_) {}
      }
    } catch (err) {
      console.error('Exception liking cat:', err);
      setCats((current) =>
        current.map((item) =>
          item.id === catId ? { ...item, likes: (item.likes ?? 1) - 1 } : item
        ),
      );
    }

    // Record the like in the likes table so it doesn't reappear on reload
    if (session?.user) {
      try {
        const { error: upsertErr } = await supabase.from('likes').upsert(
          { cat_id: catId, user_id: session.user.id },
          { onConflict: 'cat_id, user_id' },
        );
        if (upsertErr) console.error('Error recording like:', upsertErr);
      } catch (err) {
        console.error('Exception recording like:', err);
      }
    }
  };

  const advanceCard = () => {
    setCurrentIndex((index) => Math.min(index + 1, cats.length));
  };

  const handleDecision = async (decision: 'pass' | 'like') => {
    if (!currentCat) return;

    if (decision === 'like') {
      if (likedIds.has(currentCat.id)) return;
      setLikedIds((prev) => new Set(prev).add(currentCat.id));
      setLastDecision({ catId: currentCat.id, shelterId: currentCat.shelter_id, decision: 'like' });
      await updateLike(currentCat.id, currentCat.shelter_id);
    } else {
      if (passedIds.has(currentCat.id)) return;
      setPassedIds((prev) => new Set(prev).add(currentCat.id));
      setLastDecision({ catId: currentCat.id, shelterId: currentCat.shelter_id, decision: 'pass' });
      try {
        const raw = await AsyncStorage.getItem(PASSED_IDS_KEY);
        const ids: string[] = raw ? JSON.parse(raw) : [];
        if (!ids.includes(currentCat.id)) {
          ids.push(currentCat.id);
          await AsyncStorage.setItem(PASSED_IDS_KEY, JSON.stringify(ids));
        }
      } catch (err) {
        console.error('Error saving pass:', err);
      }
    }

    advanceCard();
  };

  const undoLastDecision = async () => {
    if (!lastDecision || currentIndex <= 0) return;
    const { catId, decision } = lastDecision;
    try {
      if (decision === 'like') {
        setLikedIds((prev) => {
          const next = new Set(prev);
          next.delete(catId);
          return next;
        });
        setCats((current) =>
          current.map((item) =>
            item.id === catId ? { ...item, likes: Math.max((item.likes ?? 1) - 1, 0) } : item
          )
        );
        if (isSupabaseConfigured && session?.user) {
          await supabase.from('likes').delete().eq('cat_id', catId).eq('user_id', session.user.id);
          await supabase.rpc('decrement_cat_likes', { cat_id: catId });
        }
      } else {
        setPassedIds((prev) => {
          const next = new Set(prev);
          next.delete(catId);
          return next;
        });
        try {
          const raw = await AsyncStorage.getItem(PASSED_IDS_KEY);
          const ids: string[] = raw ? JSON.parse(raw) : [];
          await AsyncStorage.setItem(PASSED_IDS_KEY, JSON.stringify(ids.filter((id) => id !== catId)));
        } catch (err) {
          console.error('Error undoing pass:', err);
        }
      }
    } catch (err) {
      console.error('Undo decision error:', err);
    }
    setCurrentIndex((index) => Math.max(0, index - 1));
    pan.setValue({ x: 0, y: 0 });
    setLastDecision(null);
  };

  const animateDecision = (decision: 'pass' | 'like') => {
    Animated.timing(pan, {
      toValue: {
        x: decision === 'like' ? flyAwayDistance : -flyAwayDistance,
        y: 24,
      },
      duration: 220,
      useNativeDriver: false,
    }).start(() => {
      handleDecision(decision);
    });
  };

  const resetDeck = () => {
    setCurrentIndex(0);
    setLastDecision(null);
    setExpanded(false);
    pan.setValue({ x: 0, y: 0 });
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) =>
          Math.abs(gesture.dx) > 8 || Math.abs(gesture.dy) > 8,
        onPanResponderMove: Animated.event([null, { dx: pan.x, dy: pan.y }], {
          useNativeDriver: false,
        }),
        onPanResponderRelease: (_, gesture) => {
          if (gesture.dx > swipeThreshold) {
            animateDecision('like');
            return;
          }

          if (gesture.dx < -swipeThreshold) {
            animateDecision('pass');
            return;
          }

          Animated.spring(pan, {
            toValue: { x: 0, y: 0 },
            friction: 6,
            useNativeDriver: false,
          }).start();
        },
      }),
    [currentCat, pan],
  );

  const renderCatCard = (cat: Cat, isTopCard: boolean) => (
    <View style={[styles.card, !isTopCard && styles.nextCard]}>
      {cat.image_urls && cat.image_urls.length > 0 ? (
        <Pressable
          accessibilityLabel={cat.name}
          onPress={() => router.push(`/cat/${cat.id}`)}
          style={[styles.image, compact && styles.imageCompact]}
        >
          <Image source={{ uri: cat.image_urls[0] }} style={styles.imageFill} />
        </Pressable>
      ) : (
        <Pressable
          accessibilityLabel={cat.name}
          onPress={() => router.push(`/cat/${cat.id}`)}
          style={[styles.placeholderImage, compact && styles.imageCompact]}
        >
          <FontAwesome name="paw" size={64} color="#ddd" />
        </Pressable>
      )}

      {isTopCard && (
        <>
          <Animated.View style={[styles.stamp, styles.likeStamp, { opacity: likeOpacity }]}>
            <Text style={[styles.stampText, styles.likeStampText]}>LIKE</Text>
          </Animated.View>
          <Animated.View style={[styles.stamp, styles.passStamp, { opacity: passOpacity }]}>
            <Text style={[styles.stampText, styles.passStampText]}>NOPE</Text>
          </Animated.View>
        </>
      )}

      <View style={[styles.cardContent, compact && styles.cardContentCompact]}>
        <View style={styles.titleRow}>
          <TouchableOpacity
            style={styles.titleBlock}
            activeOpacity={0.75}
            onPress={() => router.push(`/cat/${cat.id}`)}
          >
            <Text style={styles.name}>{cat.name}</Text>
            <Text style={styles.meta}>
              {cat.age ?? t('cats.ageUnknown')} • {cat.breed ?? t('cats.mixedBreed')}
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.detailRow}>
          <FontAwesome name="map-marker" size={14} color="#666" />
          <Text style={styles.detailText}>{distanceLabel(cat.distance_km, t)} • {cat.location}</Text>
        </View>

        <View style={styles.badgeRow}>
          {!!cat.health_status && (
            <View style={styles.healthBadge}>
              <Text style={styles.healthText}>{cat.health_status}</Text>
            </View>
          )}
        </View>

        <Pressable onPress={() => setExpanded((value) => !value)}>
          <Text numberOfLines={expanded ? undefined : 2} style={styles.description}>
            {cat.description}
          </Text>
        </Pressable>

        <View style={styles.monetizationBar}>
          <DonateButton catId={cat.id} catName={cat.name} shelterId={cat.shelter_id} />
          <SponsorButton catId={cat.id} catName={cat.name} shelterId={cat.shelter_id} />
        </View>

        <TouchableOpacity
          style={styles.viewDetails}
          onPress={() => router.push(`/cat/${cat.id}`)}
        >
          <Text style={styles.viewDetailsText}>{t('cats.viewFull')}</Text>
          <FontAwesome name="chevron-right" size={12} color={Colors.primary} />
        </TouchableOpacity>

        <View style={styles.likesRow}>
          <FontAwesome name="heart" size={14} color="#ff3b30" />
          <Text style={styles.likesText}>{t('cats.peopleInterested', { n: cat.likes })}</Text>
        </View>
      </View>
    </View>
  );

  if (profile?.role === 'centro') {
    return <ShelterDashboard profile={profile} />;
  }

  return (
    <View style={[styles.container, { paddingBottom: Math.max(insets.bottom, 12) }]}>
      {loading ? (
        <View style={styles.centered}>
          <Text style={styles.loadingText}>{t('cats.loadingCats')}</Text>
        </View>
      ) : (
        <>
          {!isSupabaseConfigured && (
            <View style={styles.demoBanner}>
              <Text style={styles.demoBannerText}>
                {t('cats.demoBanner')}
              </Text>
            </View>
          )}

          <View style={styles.header}>
            <View>
              <Text style={styles.heading}>{t('cats.title')}</Text>
              <Text style={styles.subheading}>{t('cats.subtitle')}</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <TouchableOpacity onPress={() => router.push('/matches')}>
                <FontAwesome name="history" size={20} color={Colors.primary} />
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setShowMap(!showMap)}>
                <FontAwesome name={showMap ? 'list' : 'map'} size={20} color={Colors.primary} />
              </TouchableOpacity>
              <Text style={styles.progress}>
                {filteredCats.length === 0 ? 0 : Math.min(currentIndex + 1, filteredCats.length)} / {filteredCats.length}
              </Text>
            </View>
          </View>

          <View style={styles.searchRow}>
            <FontAwesome name="search" size={14} color={Colors.gray} />
            <TextInput placeholder={t('cats.search')} value={search} onChangeText={setSearch} style={styles.searchInput} placeholderTextColor={Colors.gray} />
            {search.length > 0 && <TouchableOpacity onPress={() => setSearch('')}><FontAwesome name="times-circle" size={16} color={Colors.gray} /></TouchableOpacity>}
          </View>
          <View style={styles.filterRow}>
            <FontAwesome name="smile-o" size={14} color={Colors.gray} />
            {['friendly','playful','calm','cuddly'].map((t) => (
              <TouchableOpacity key={t} style={[styles.distChip, temperamentFilter===t && styles.distChipActive]} onPress={()=>setTemperamentFilter(temperamentFilter===t?null:t)}>
                <Text style={[styles.distChipText, temperamentFilter===t && styles.distChipTextActive]}>{t}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {myLat && myLng && (
            <View style={styles.filterRow}>
              <FontAwesome name="location-arrow" size={14} color={Colors.gray} />
              {[1, 5, 10, 25, 50, 100, 200].map((km) => (
                <TouchableOpacity
                  key={km}
                  style={[styles.distChip, maxDistance === km && styles.distChipActive]}
                  onPress={() => setMaxDistance(km)}
                >
                  <Text style={[styles.distChipText, maxDistance === km && styles.distChipTextActive]}>
                    {km}
                  </Text>
                </TouchableOpacity>
              ))}
              <Text style={styles.filterLabel}>{t('cats.km')}</Text>
            </View>
          )}

          {showMap && myLat && myLng && (
            <View style={{ marginBottom: 10 }}>
              <StaticMap latitude={myLat} longitude={myLng} height={compact ? 150 : 220} zoom={10} />
            </View>
          )}

          <View style={styles.deck}>
            {currentCat ? (
              <>
                {nextCat && renderCatCard(nextCat, false)}
                <Animated.View
                  style={[styles.topCard, animatedCardStyle]}
                  {...panResponder.panHandlers}
                >
                  {renderCatCard(currentCat, true)}
                </Animated.View>
              </>
            ) : (
              <View style={styles.doneState}>
                <FontAwesome name="search" size={54} color="#0066ff" />
                <Text style={styles.doneTitle}>{t('cats.noMore')}</Text>
                <Text style={styles.doneText}>{t('cats.noMoreSub')}</Text>
                <Pressable style={styles.resetButton} onPress={resetDeck}>
                  <Text style={styles.resetButtonText}>{t('cats.reload')}</Text>
                </Pressable>
                {lastDecision && (
                  <Pressable style={styles.undoLastButton} onPress={undoLastDecision}>
                    <FontAwesome name="undo" size={14} color={Colors.primary} />
                    <Text style={styles.undoLastText}>{t('cats.undo')}</Text>
                  </Pressable>
                )}
              </View>
            )}
          </View>

          {currentCat && (
            <View style={styles.actions}>
              <Pressable
                accessibilityLabel="Pass"
                style={({ pressed }) => [styles.actionButton, styles.passButton, pressed && styles.actionPressed]}
                onPress={() => animateDecision('pass')}
              >
                <FontAwesome name="times" size={28} color="#ff3b30" />
              </Pressable>
              <Pressable
                accessibilityLabel={t('cats.undo')}
                style={({ pressed }) => [styles.actionButton, styles.undoButton, (!lastDecision || currentIndex <= 0) && styles.actionDisabled, pressed && styles.actionPressed]}
                onPress={undoLastDecision}
                disabled={!lastDecision || currentIndex <= 0}
              >
                <FontAwesome name="undo" size={22} color={Colors.primary} />
              </Pressable>
              <Pressable
                accessibilityLabel="Like"
                style={({ pressed }) => [styles.actionButton, styles.likeButton, pressed && styles.actionPressed]}
                onPress={() => animateDecision('like')}
              >
                <FontAwesome name="heart" size={28} color="#1fbf75" />
              </Pressable>
            </View>
          )}
        </>
      )}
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
  loadingText: {
    color: '#666',
    fontSize: 16,
  },
  demoBanner: {
    backgroundColor: '#fff7e6',
    borderColor: '#f2c46d',
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 10,
    padding: 10,
  },
  demoBannerText: {
    color: '#76520f',
    fontSize: 13,
    textAlign: 'center',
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
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 10,
    paddingHorizontal: 4,
    flexWrap: 'wrap',
  },
  filterLabel: {
    fontSize: 12,
    color: Colors.gray,
    fontWeight: '600',
  },
  distChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: '#eef2ff',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  distChipActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  distChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primary,
  },
  distChipTextActive: {
    color: '#fff',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#fff',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#eee',
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#111',
    paddingVertical: 0,
  },
  progress: {
    color: '#666',
    fontSize: 14,
    fontWeight: '700',
  },
  deck: {
    flex: 1,
    flexShrink: 1,
    minHeight: 0,
    justifyContent: 'center',
  },
  topCard: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  card: {
    backgroundColor: '#fff',
    borderRadius: 28,
    elevation: 8,
    height: '100%',
    overflow: 'hidden',
    shadowColor: '#1B1713',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.10,
    shadowRadius: 24,
  },
  nextCard: {
    opacity: 0.72,
    transform: [{ scale: 0.95 }, { translateY: 16 }],
  },
  image: {
    backgroundColor: '#e7e7e7',
    height: '52%',
    width: '100%',
  },
  placeholderImage: {
    alignItems: 'center',
    backgroundColor: '#eceff3',
    height: '52%',
    justifyContent: 'center',
    width: '100%',
  },
  imageCompact: {
    height: '42%',
  },
  imageFill: {
    width: '100%',
    height: '100%',
  },
  cardContentCompact: {
    padding: 12,
    marginTop: -22,
  },
  stamp: {
    borderRadius: 8,
    borderWidth: 4,
    paddingHorizontal: 14,
    paddingVertical: 6,
    position: 'absolute',
    top: 26,
    zIndex: 2,
  },
  likeStamp: {
    borderColor: '#1fbf75',
    right: 24,
    transform: [{ rotate: '12deg' }],
  },
  passStamp: {
    borderColor: '#ff3b30',
    left: 24,
    transform: [{ rotate: '-12deg' }],
  },
  stampText: {
    fontSize: 28,
    fontWeight: '900',
  },
  likeStampText: {
    color: '#1fbf75',
  },
  passStampText: {
    color: '#ff3b30',
  },
  cardContent: {
    flex: 1,
    marginHorizontal: 14,
    marginTop: -30,
    marginBottom: 14,
    backgroundColor: '#fff',
    borderRadius: 24,
    padding: 16,
    elevation: 5,
    shadowColor: '#1B1713',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.08,
    shadowRadius: 18,
  },
  titleRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'space-between',
  },
  titleBlock: {
    flex: 1,
  },
  name: {
    color: Colors.ink,
    fontSize: 28,
    fontWeight: '800',
  },
  meta: {
    color: '#6B6259',
    fontSize: 13,
    marginTop: 2,
  },
  detailRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    marginTop: 8,
  },
  detailText: {
    color: '#666',
    flex: 1,
    fontSize: 13,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 10,
  },
  healthBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#e8f4ff',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  healthText: {
    color: '#0066ff',
    fontSize: 12,
    fontWeight: '700',
  },
  description: {
    color: '#3D362F',
    fontSize: 14,
    lineHeight: 20,
    marginTop: 9,
  },
  monetizationBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 14,
  },
  viewDetails: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 12,
  },
  viewDetailsText: {
    color: Colors.primary,
    fontSize: 13,
    fontWeight: '700',
  },
  likesRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    marginTop: 'auto',
    paddingTop: 8,
  },
  likesText: {
    color: '#9b1d1d',
    fontSize: 12,
    fontWeight: '700',
  },
  actions: {
    flexDirection: 'row',
    gap: 32,
    justifyContent: 'center',
    paddingBottom: 8,
    paddingTop: 18,
  },
  actionButton: {
    alignItems: 'center',
    backgroundColor: '#fff',
    borderRadius: 999,
    elevation: 4,
    height: 68,
    justifyContent: 'center',
    shadowColor: '#1B1713',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.08,
    shadowRadius: 16,
    width: 68,
  },
  actionPressed: {
    transform: [{ scale: 0.94 }],
    opacity: 0.92,
  },
  passButton: {
    borderColor: '#ffd2d2',
    borderWidth: 1,
  },
  likeButton: {
    borderColor: '#c8f1dc',
    borderWidth: 1,
  },
  undoButton: {
    width: 56,
    height: 56,
    borderColor: Colors.borderSoft,
    borderWidth: 1,
  },
  actionDisabled: {
    opacity: 0.35,
  },
  doneState: {
    alignItems: 'center',
    backgroundColor: '#fff',
    borderRadius: 24,
    gap: 10,
    justifyContent: 'center',
    flex: 1,
    minHeight: 0,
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
  resetButton: {
    backgroundColor: '#0066ff',
    borderRadius: 8,
    marginTop: 8,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  resetButtonText: {
    color: '#fff',
    fontWeight: '800',
  },
  undoLastButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: Colors.primary,
    backgroundColor: '#fff',
  },
  undoLastText: {
    color: Colors.primary,
    fontWeight: '800',
  },
});
