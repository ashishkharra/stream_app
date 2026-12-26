/**
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import App from '../App';
import { useStreamStore } from '../src/state/useStreamStore';
import {
  maskStreamKey,
  validateIngestUrl,
  validateStreamKey,
} from '../src/utils/validation';

test('renders correctly', async () => {
  let renderer: ReactTestRenderer.ReactTestRenderer | undefined;
  await ReactTestRenderer.act(() => {
    renderer = ReactTestRenderer.create(<App />);
  });
  await ReactTestRenderer.act(() => {
    renderer?.unmount();
  });
});

test('validates RTMPS ingest URLs and stream keys', () => {
  expect(validateIngestUrl('rtmp://a.rtmp.youtube.com/live2')).toMatch(/rtmps:\/\//);
  expect(validateIngestUrl('rtmps://a.rtmps.youtube.com/live2')).toBeNull();
  expect(validateStreamKey('')).toBeTruthy();
  expect(validateStreamKey('ab cd')).toBeTruthy();
  expect(validateStreamKey('abcd-1234-efgh')).toBeNull();
  expect(maskStreamKey('abcd-1234-efgh')).toBe('••••-••••-efgh');
});

test('keeps 30-second telemetry ring buffer bounded', () => {
  const store = useStreamStore.getState();
  store.resetSession();

  for (let i = 1; i <= 35; i++) {
    useStreamStore.getState().pushTelemetry({
      timestamp: i * 1000,
      bitrateKbps: 3000 + i,
      droppedFrames: 0,
      fps: 30,
    });
  }

  const next = useStreamStore.getState();
  expect(next.telemetryRing).toHaveLength(30);
  expect(next.telemetryRing[0].bitrateKbps).toBe(3006);
  expect(next.telemetryRing[29].bitrateKbps).toBe(3035);
});
