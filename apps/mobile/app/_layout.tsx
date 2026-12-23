import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useFonts } from 'expo-font';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as Sentry from '@sentry/react-native';
import { usePartnerSync } from '@/lib/partner-offline';
import { useRouteGuard } from '@/lib/guard';
import { useRecoveryLinks } from '@/lib/recovery';
import { AppBackdrop } from '@/components/ui';
import { configureNotificationSound } from '@/lib/notifications';
import soraFont from '../assets/fonts/Sora-Variable.ttf';
import '../global.css';

Sentry.init({
  dsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
  enabled: Boolean(process.env.EXPO_PUBLIC_SENTRY_DSN),
  environment: process.env.EXPO_PUBLIC_APP_ENV ?? 'development',
  sendDefaultPii: false,
});

function RootLayout() {
  usePartnerSync();
  useEffect(() => {
    void configureNotificationSound();
  }, []);

  useRecoveryLinks();
  const { ready } = useRouteGuard();
  const [fontsLoaded] = useFonts({
    Sora: soraFont,
  });

  if (!ready || !fontsLoaded) {
    return (
      <AppBackdrop>
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator
            size="large"
            color="#7B2FBE"
            accessibilityLabel="Loading session"
          />
        </View>
      </AppBackdrop>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: '#F6F4FB' },
        }}
      >
        <Stack.Screen name="(app)" />
        <Stack.Screen name="update-password" />
        <Stack.Screen name="brand-select" />
      </Stack>
    </SafeAreaProvider>
  );
}

export default Sentry.wrap(RootLayout);
