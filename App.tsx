import React, { useEffect, useState } from 'react';
import {
  Linking,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StreamBridge } from './src/native/StreamBridge';
import { LiveStudioScreen } from './src/screens/LiveStudioScreen';
import { SlotsScreen } from './src/screens/SlotsScreen';
import { useStreamStore } from './src/state/useStreamStore';

type Tab = 'studio' | 'slots';

export default function App() {
  const [tab, setTab] = useState<Tab>('studio');
  const hydrateVault = useStreamStore(s => s.hydrateVault);
  const refreshYouTubeStatus = useStreamStore(s => s.refreshYouTubeStatus);
  const setSessionState = useStreamStore(s => s.setSessionState);
  const pushTelemetry = useStreamStore(s => s.pushTelemetry);
  const tickElapsed = useStreamStore(s => s.tickElapsed);

  useEffect(() => {
    hydrateVault();
  }, [hydrateVault]);

  useEffect(() => {
    const sub = Linking.addEventListener('url', ({ url }) => {
      if (url.startsWith('rtmpspush://oauth-callback')) {
        refreshYouTubeStatus().catch(() => {});
      }
    });
    return () => sub.remove();
  }, [refreshYouTubeStatus]);

  useEffect(() => {
    const unsubscribe = StreamBridge.subscribe(
      stateEvent => {
        setSessionState(stateEvent.state, {
          reconnectAttempt: stateEvent.reconnectAttempt,
          errorMessage: stateEvent.errorMessage ?? null,
        });
      },
      telemetryEvent => {
        pushTelemetry({
          timestamp: Date.now(),
          bitrateKbps: telemetryEvent.bitrateKbps,
          droppedFrames: telemetryEvent.droppedFrames,
          fps: telemetryEvent.fps,
        });
      },
    );

    return unsubscribe;
  }, [pushTelemetry, setSessionState]);

  useEffect(() => {
    const timer = setInterval(() => {
      tickElapsed();
    }, 1000);
    return () => clearInterval(timer);
  }, [tickElapsed]);

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.root}>
        <StatusBar barStyle="light-content" />
        <View style={styles.header}>
          <Text style={styles.title}>RTMPS Push</Text>
          <View style={styles.tabBar}>
            <Pressable
              onPress={() => setTab('studio')}
              style={[styles.tabBtn, tab === 'studio' && styles.tabBtnActive]}>
              <Text
                style={[
                  styles.tabText,
                  tab === 'studio' && styles.tabTextActive,
                ]}>
                Live Studio
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setTab('slots')}
              style={[styles.tabBtn, tab === 'slots' && styles.tabBtnActive]}>
              <Text
                style={[
                  styles.tabText,
                  tab === 'slots' && styles.tabTextActive,
                ]}>
                Slots & Keys
              </Text>
            </Pressable>
          </View>
        </View>

        {tab === 'studio' ? (
          <LiveStudioScreen onOpenSlots={() => setTab('slots')} />
        ) : (
          <SlotsScreen onOpenStudio={() => setTab('studio')} />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0B0F17' },
  header: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 12,
    borderBottomColor: '#1F2937',
    borderBottomWidth: 1,
  },
  title: {
    color: '#F9FAFB',
    fontSize: 18,
    fontWeight: '800',
    marginBottom: 10,
  },
  tabBar: { flexDirection: 'row', gap: 8 },
  tabBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#151B26',
    alignItems: 'center',
  },
  tabBtnActive: { backgroundColor: '#2563EB' },
  tabText: { color: '#9CA3AF', fontWeight: '700', fontSize: 13 },
  tabTextActive: { color: '#FFFFFF' },
});
