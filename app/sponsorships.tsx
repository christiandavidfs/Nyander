import { useCallback, useEffect, useState } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet, ActivityIndicator, Alert, Modal, Platform, Linking,
} from 'react-native';
import { useRouter, Stack, useFocusEffect } from 'expo-router';
import { FontAwesome } from '@expo/vector-icons';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { Colors } from '@/constants/Colors';
import { useI18n } from '@/i18n';
import type { Sponsorship } from '@/types';

type Enriched = Sponsorship & { cat_name: string };

export default function MySponsorshipsScreen() {
  const router = useRouter();
  const { t } = useI18n();
  const [items, setItems] = useState<Enriched[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Enriched | null>(null);
  const [selectedAmount, setSelectedAmount] = useState(20);
  const [changing, setChanging] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data } = await supabase
        .from('sponsorships')
        .select('*')
        .eq('user_id', session.user.id)
        .order('created_at', { ascending: false });
      if (!data) return;
      const enriched = await Promise.all(
        (data as Sponsorship[]).map(async (s) => {
          const { data: cat } = await supabase.from('cats').select('name').eq('id', s.cat_id).maybeSingle();
          return { ...s, cat_name: (cat as any)?.name ?? t('common.cat') };
        })
      );
      setItems(enriched);
    } catch (err) {
      console.error('Error loading sponsorships:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) { setLoading(false); return; }
    load();
  }, [load]);

  useFocusEffect(useCallback(() => { if (isSupabaseConfigured) load(); }, [load]));

  const openEditor = (s: Enriched) => {
    setEditing(s);
    setSelectedAmount(Number(s.amount) || 20);
  };

  const handleChangeAmount = async () => {
    if (!editing) return;
    if (selectedAmount === Number(editing.amount)) {
      Alert.alert(t('common.error'), t('sponsorships.sameAmount'));
      return;
    }
    setChanging(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const userId = session?.user?.id;
      if (!userId) throw new Error(t('sponsorBtn.signInRequired'));
      const apiUrl = process.env.EXPO_PUBLIC_API_URL || 'https://chfxzyyxellkdyvwgplw.supabase.co/functions/v1/paypal-api';
      const res = await fetch(`${apiUrl}/api/paypal/create-subscription`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ catId: editing.cat_id, shelterId: editing.shelter_id, amount: selectedAmount, userId }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.mock) {
        setEditing(null);
        await load();
        Alert.alert(t('common.success'), t('sponsorships.changeTitle'));
        return;
      }
      if (data.approval_url) {
        if (Platform.OS === 'web') {
          window.open(data.approval_url, '_blank');
        } else {
          await Linking.openURL(data.approval_url);
        }
        setEditing(null);
        await load();
        Alert.alert(t('sponsorBtn.pendingTitle'), t('sponsorships.pendingChange'));
        return;
      }
      throw new Error(data.error || t('sponsorBtn.genericError'));
    } catch (err: any) {
      Alert.alert(t('common.error'), err.message);
    } finally {
      setChanging(false);
    }
  };

  const handleCancel = (s: Enriched) => {
    Alert.alert(t('sponsorships.confirmTitle'), t('sponsorships.confirmMsg', { name: s.cat_name }), [
      { text: t('sponsorships.keep'), style: 'cancel' },
      {
        text: t('sponsorships.stop'), style: 'destructive',
        onPress: async () => {
          try {
            const apiUrl = process.env.EXPO_PUBLIC_API_URL || 'https://chfxzyyxellkdyvwgplw.supabase.co/functions/v1/paypal-api';
            await fetch(`${apiUrl}/api/paypal/cancel-subscription`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ subscriptionId: s.paypal_subscription_id }),
            }).catch(() => null);
            await supabase.from('sponsorships').update({ status: 'canceled', canceled_at: new Date().toISOString() }).eq('id', s.id);
            setItems((prev) => prev.map((i) => i.id === s.id ? { ...i, status: 'canceled' } : i));
          } catch (err: any) {
            Alert.alert('Error', err.message);
          }
        },
      },
    ]);
  };

  if (loading) {
    return <View style={styles.centered}><ActivityIndicator size="large" color={Colors.primary} /></View>;
  }

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: t('sponsorships.title'), headerTintColor: Colors.primary }} />
      <View style={styles.header}>
        <FontAwesome name="heart" size={18} color={Colors.primary} />
        <Text style={styles.headerText}>{t('sponsorships.header')}</Text>
      </View>
      {items.length === 0 ? (
        <View style={styles.centered}>
          <FontAwesome name="heart-o" size={48} color={Colors.lightGray} />
          <Text style={styles.empty}>{t('sponsorships.empty')}</Text>
          <TouchableOpacity style={styles.cta} onPress={() => router.push('/cats')}>
            <Text style={styles.ctaText}>{t('sponsorships.discover')}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(i) => i.id}
          contentContainerStyle={{ padding: 12, gap: 12 }}
          renderItem={({ item }) => {
            const statusLabel = item.status === 'active' ? t('sponsorships.active') : item.status === 'pending' ? t('sponsorships.pending') : t('sponsorships.canceled');
            return (
            <View style={styles.card}>
              <TouchableOpacity
                style={styles.cardMain}
                activeOpacity={0.85}
                onPress={() => router.push(`/cat/${item.cat_id}`)}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>{item.cat_name}</Text>
                  <Text style={styles.meta}>{t('sponsorships.perMonth', { n: item.amount })} • {statusLabel}</Text>
                </View>
                <FontAwesome name="chevron-right" size={14} color={Colors.gray} />
              </TouchableOpacity>
              {item.status !== 'canceled' && (
                <>
                  <TouchableOpacity style={styles.editBtn} activeOpacity={0.85} onPress={() => openEditor(item)}>
                    <FontAwesome name="pencil" size={13} color={Colors.primary} />
                    <Text style={styles.editText}>{t('sponsorships.changeAmount')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.cancelBtn} onPress={() => handleCancel(item)}>
                    <Text style={styles.cancelText}>{t('sponsorships.stop')}</Text>
                  </TouchableOpacity>
                </>
              )}
            </View>
            );
          }}
        />
      )}

      <Modal visible={!!editing} transparent animationType="fade">
        <View style={styles.overlay}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>{t('sponsorships.changeTitle')}</Text>
            <Text style={styles.modalMsg}>{editing ? t('sponsorships.changeMsg', { name: editing.cat_name }) : ''}</Text>
            <View style={styles.amountRow}>
              {Array.from(new Set([10, 20, 50, editing ? Number(editing.amount) : 20])).sort((a, b) => a - b).map((a) => (
                <TouchableOpacity
                  key={a}
                  style={[styles.amountChip, selectedAmount === a && styles.amountChipActive]}
                  onPress={() => setSelectedAmount(a)}
                >
                  <Text style={[styles.amountChipText, selectedAmount === a && styles.amountChipTextActive]}>€{a}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <TouchableOpacity
              style={[styles.confirmBtn, changing && styles.confirmBtnDisabled]}
              activeOpacity={0.85}
              disabled={changing}
              onPress={handleChangeAmount}
            >
              {changing ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.confirmBtnText}>{t('sponsorships.changeAmount')}</Text>
              )}
            </TouchableOpacity>
            <TouchableOpacity style={styles.cancelBtnModal} onPress={() => setEditing(null)} disabled={changing}>
              <Text style={styles.cancelText}>{t('matches.cancel')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12, padding: 40 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, backgroundColor: '#eef2ff' },
  headerText: { fontSize: 13, fontWeight: '700', color: Colors.primary, flex: 1 },
  card: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', padding: 14, borderRadius: 20, gap: 10, elevation: 3, shadowColor: '#1B1713', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 16 },
  cardMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { fontSize: 16, fontWeight: '700', color: '#111' },
  meta: { fontSize: 12, color: Colors.gray, marginTop: 2 },
  cancelBtn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: Colors.error },
  cancelText: { fontSize: 13, fontWeight: '700', color: Colors.error },
  editBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: Colors.primary },
  editText: { fontSize: 13, fontWeight: '700', color: Colors.primary },
  overlay: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.5)', padding: 24 },
  modal: { backgroundColor: '#fff', borderRadius: 24, padding: 24, width: '100%', maxWidth: 360, alignItems: 'center' },
  modalTitle: { fontSize: 18, fontWeight: '800', color: Colors.ink, marginBottom: 6, textAlign: 'center' },
  modalMsg: { fontSize: 13, color: Colors.gray, textAlign: 'center', marginBottom: 18, lineHeight: 18 },
  amountRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginBottom: 20 },
  amountChip: { paddingHorizontal: 18, paddingVertical: 10, borderRadius: 999, backgroundColor: '#eef2ff' },
  amountChipActive: { backgroundColor: Colors.primary },
  amountChipText: { fontSize: 15, fontWeight: '700', color: Colors.primary },
  amountChipTextActive: { color: '#fff' },
  confirmBtn: { width: '100%', alignItems: 'center', paddingVertical: 13, borderRadius: 999, backgroundColor: Colors.primary },
  confirmBtnDisabled: { opacity: 0.6 },
  confirmBtnText: { color: '#fff', fontSize: 15, fontWeight: '800' },
  cancelBtnModal: { paddingVertical: 10, marginTop: 6 },
  empty: { fontSize: 14, color: Colors.gray, textAlign: 'center' },
  cta: { backgroundColor: Colors.primary, paddingHorizontal: 24, paddingVertical: 12, borderRadius: 12, marginTop: 8 },
  ctaText: { color: '#fff', fontWeight: '700', fontSize: 15 },
});
