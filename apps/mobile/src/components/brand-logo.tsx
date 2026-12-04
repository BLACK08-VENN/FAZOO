import { Image, View } from 'react-native';
import { ADMIN_SITE_URL } from '../lib/site-url';

function logoUri(path: string): string {
  return /^https?:\/\//.test(path)
    ? path
    : `${ADMIN_SITE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

export function BrandLogo({
  name,
  slug,
  logoUrl,
}: {
  name: string;
  slug: string;
  logoUrl: string | null;
}) {
  if (!logoUrl) return null;

  return (
    <View className="h-16 overflow-hidden rounded-xl border border-edge bg-white">
      <Image
        source={{ uri: logoUri(logoUrl) }}
        accessibilityLabel={`${name} logo`}
        className="h-full w-full"
        resizeMode={slug === 'lenovo-nigeria' ? 'cover' : 'contain'}
      />
    </View>
  );
}
