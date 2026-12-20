import type { Cat } from '@/types';

export const toCat = (item: Record<string, unknown>): Cat => ({
  id: (item.id as string) ?? `cat-${Date.now()}`,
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
