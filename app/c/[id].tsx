import { useEffect, useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, Image, Platform, ActivityIndicator,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { FontAwesome } from '@expo/vector-icons';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { Colors } from '@/constants/Colors';
import { useI18n } from '@/i18n';
import { catDeepLink, APP_DOWNLOAD_URL } from '@/lib/links';

export default function ShortLink() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { t } = useI18n();
  const [cat, setCat] = useState<{ name: string; image_urls?: string[] } | null>(null);
  const [chooser, setChooser] = useState(false);

  useEffect(() => {
    if (!id) return;
    if (Platform.OS !== 'web') {
      router.replace(`/cat/${id}`);
      return;
    }
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const mobile = /Android|iPhone|iPad|iPod/i.test(ua);
    if (!mobile) {
      router.replace(`/cat/${id}`);
      return;
    }
    setChooser(true);
    if (isSupabaseConfigured) {
      supabase.from('cats').select('name,image_urls').eq('id', id).maybeSingle().then(({ data }) => {
        if (data) setCat(data as { name: string; image_urls?: string[] });
      });
    }
  }, [id]);

  if (Platform.OS !== 'web' || !chooser) return null;

  const openApp = () => {
    if (typeof window !== 'undefined') window.location.href = catDeepLink(String(id));
  };
  const openWeb = () => {
    router.replace(`/cat/${id}`);
  };
  const downloadApp = () => {
    if (typeof window !== 'undefined') window.location.href = APP_DOWNLOAD_URL;
  };

  return (
    <View style={styles.container}>
      <View style={styles.card}>
        {cat?.image_urls?.[0] ? (
          <Image source={{ uri: cat.image_urls[0] }} style={styles.image} />
        ) : (
          <View style={[styles.image, styles.placeholder]}>
            <FontAwesome name="paw" size={40} color="#ccc" />
          </View>
        )}
        <Text style={styles.title}>{cat?.name ?? t('common.cat')}</Text>
        <Text style={styles.subtitle}>{t('catDetail.shortLinkSubtitle')}</Text>

        <TouchableOpacity style={styles.appBtn} activeOpacity={0.85} onPress={openApp}>
          <FontAwesome name="mobile" size={16} color="#fff" />
          <Text style={styles.appBtnText}>{t('catDetail.shortLinkOpenApp')}</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.webBtn} activeOpacity={0.85} onPress={openWeb}>
          <FontAwesome name="globe" size={16} color={Colors.primary} />
          <Text style={styles.webBtnText}>{t('catDetail.shortLinkOpenWeb')}</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.webBtn} activeOpacity={0.85} onPress={downloadApp}>
          <FontAwesome name="download" size={16} color={Colors.primary} />
          <Text style={styles.webBtnText}>{t('catDetail.shortLinkDownload')}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: '#fff',
    borderRadius: 28,
    padding: 24,
    alignItems: 'center',
    elevation: 4,
    shadowColor: '#1B1713',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.1,
    shadowRadius: 24,
  },
  image: { width: 160, height: 160, borderRadius: 24, marginBottom: 16, backgroundColor: '#eee' },
  placeholder: { alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 24, fontWeight: '800', color: Colors.ink, textAlign: 'center' },
  subtitle: { fontSize: 14, color: Colors.gray, marginTop: 6, marginBottom: 20, textAlign: 'center' },
  appBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    width: '100%',
    paddingVertical: 14,
    borderRadius: 999,
    backgroundColor: Colors.primary,
  },
  appBtnText: { color: '#fff', fontSize: 16, fontWeight: '800' },
  webBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    width: '100%',
    paddingVertical: 14,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: Colors.primary,
    marginTop: 10,
  },
  webBtnText: { color: Colors.primary, fontSize: 16, fontWeight: '800' },
});
