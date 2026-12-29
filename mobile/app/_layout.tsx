import { LeagueGothic_400Regular } from '@expo-google-fonts/league-gothic/400Regular';
import { LibreFranklin_400Regular } from '@expo-google-fonts/libre-franklin/400Regular';
import { LibreFranklin_600SemiBold } from '@expo-google-fonts/libre-franklin/600SemiBold';
import { LibreFranklin_700Bold } from '@expo-google-fonts/libre-franklin/700Bold';
import { SplineSansMono_400Regular } from '@expo-google-fonts/spline-sans-mono/400Regular';
import { SplineSansMono_500Medium } from '@expo-google-fonts/spline-sans-mono/500Medium';
import { SplineSansMono_700Bold } from '@expo-google-fonts/spline-sans-mono/700Bold';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import 'react-native-reanimated';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { LookProvider } from '@/components/theme';
import { LOOKS, LookId } from '@/lib/looks';
import { savedLook } from '@/lib/settings';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [loaded, error] = useFonts({
    LeagueGothic_400Regular, LibreFranklin_400Regular, LibreFranklin_600SemiBold, LibreFranklin_700Bold,
    SplineSansMono_400Regular, SplineSansMono_500Medium, SplineSansMono_700Bold,
  });
  const [look, setLook] = useState<LookId | null>(null);
  useEffect(() => { savedLook().catch(() => LOOKS[0]).then(setLook); }, []);
  const isReady = look !== null && (loaded || error !== null); // without the fonts, the system's are used
  useEffect(() => {
    if (isReady) SplashScreen.hideAsync();
  }, [isReady]);
  if (!isReady) return null;

  return (
    <SafeAreaProvider>
      <LookProvider first={look}>
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="index" options={{ title: 'RealiseRisk' }} />
        </Stack>
      </LookProvider>
      <StatusBar style="light" />
    </SafeAreaProvider>
  );
}
