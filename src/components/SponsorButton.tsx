import { useCallback, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Modal,
  ActivityIndicator,
  Platform,
  Alert,
  Linking,
} from 'react-native';
import { FontAwesome } from '@expo/vector-icons';
import { Colors } from '@/constants/Colors';
import { supabase } from '@/lib/supabase';
import { useI18n } from '@/i18n';
import { useFocusEffect, useRouter } from 'expo-router';

type Props = {
  catId: string
  catName: string
  shelterId: string
}

const SPONSOR_AMOUNTS = [10, 20, 50]

export default function SponsorButton({ catId, catName, shelterId }: Props) {
  const { t } = useI18n();
  const router = useRouter();
  const [showModal, setShowModal] = useState(false)
  const [loading, setLoading] = useState(false)
  const [existing, setExisting] = useState<{ amount: number; status: string } | null>(null)

  const loadExisting = useCallback(async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const userId = session?.user?.id
      if (!userId) { setExisting(null); return }
      const { data } = await supabase
        .from('sponsorships')
        .select('amount,status')
        .eq('user_id', userId)
        .eq('cat_id', catId)
        .in('status', ['active', 'pending'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      setExisting(data ? { amount: Number((data as any).amount), status: String((data as any).status) } : null)
    } catch (_) {
      setExisting(null)
    }
  }, [catId])

  useFocusEffect(useCallback(() => { loadExisting(); }, [loadExisting]))

  const handleSponsor = async (amount: number) => {
    setLoading(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const userId = session?.user?.id
      if (!userId) {
        Alert.alert(t('common.required'), t('sponsorBtn.signInRequired'))
        setLoading(false)
        setShowModal(false)
        return
      }
      const apiUrl = process.env.EXPO_PUBLIC_API_URL || 'https://chfxzyyxellkdyvwgplw.supabase.co/functions/v1/paypal-api'
      const res = await fetch(`${apiUrl}/api/paypal/create-subscription`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ catId, shelterId, amount, userId }),
      })
      const data = await res.json()
      if (data.mock) {
        setExisting({ amount, status: 'active' })
        Alert.alert(t('sponsorBtn.demoSuccess'), t('sponsorBtn.demoThanks'), [
          { text: t('sponsorBtn.done') },
          { text: t('sponsorBtn.viewMine'), onPress: () => router.push('/sponsorships') },
        ])
        return
      }
      if (data.approval_url) {
        setExisting({ amount, status: 'pending' })
        if (Platform.OS === 'web') {
          window.open(data.approval_url, '_blank')
        } else {
          await Linking.openURL(data.approval_url)
        }
        Alert.alert(t('sponsorBtn.pendingTitle'), t('sponsorBtn.pendingMsg'), [
          { text: t('sponsorBtn.done') },
          { text: t('sponsorBtn.viewMine'), onPress: () => router.push('/sponsorships') },
        ])
      } else if (data.error) {
        Alert.alert(t('common.error'), data.error)
      }
    } catch (err: any) {
      console.error('Sponsorship error:', err)
      const msg = err?.message?.includes('Failed to fetch') ? t('sponsorBtn.serverUnreachable') : t('sponsorBtn.genericError')
      Alert.alert(t('common.error'), msg)
    } finally {
      setLoading(false)
      setShowModal(false)
    }
  }

  return (
    <>
      <TouchableOpacity
        style={[styles.button, existing && styles.buttonActive]}
        activeOpacity={0.85}
        onPress={() => (existing ? router.push('/sponsorships') : setShowModal(true))}
      >
        <View style={styles.iconWrap}>
          <FontAwesome name="heart" size={13} color="#fff" />
        </View>
        <Text style={styles.label} numberOfLines={1}>
          {existing ? `${t('sponsorBtn.sponsoring')} €${existing.amount}` : t('sponsorBtn.button')}
        </Text>
      </TouchableOpacity>

      <Modal visible={showModal} transparent animationType="fade">
        <View style={styles.overlay}>
          <View style={styles.modal}>
            <Text style={styles.title}>{t('sponsorBtn.title', { name: catName })}</Text>
            <Text style={styles.subtitle}>{t('sponsorBtn.sub')}</Text>

            <View style={styles.amounts}>
              {SPONSOR_AMOUNTS.map((a) => (
                <TouchableOpacity
                  key={a}
                  style={styles.amountBtn}
                  onPress={() => handleSponsor(a)}
                  disabled={loading}
                >
                  {loading ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <Text style={styles.amountText}>€{a}</Text>
                  )}
                </TouchableOpacity>
              ))}
            </View>

            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={() => setShowModal(false)}
            >
              <Text style={styles.cancelText}>{t('sponsorBtn.cancel')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </>
  )
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#007aff',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 140,
    minWidth: 0,
  },
  iconWrap: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonActive: {
    backgroundColor: Colors.primary,
  },
  label: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
  },
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  modal: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 24,
    width: '80%',
    maxWidth: 320,
    alignItems: 'center',
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 14,
    color: Colors.gray,
    marginBottom: 20,
  },
  amounts: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 20,
  },
  amountBtn: {
    backgroundColor: Colors.secondary,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 12,
    minWidth: 60,
    alignItems: 'center',
  },
  amountText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  cancelBtn: {
    paddingVertical: 8,
  },
  cancelText: {
    color: Colors.gray,
    fontSize: 14,
  },
})
