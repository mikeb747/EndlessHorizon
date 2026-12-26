import { useEffect } from 'react';
import { SynthwaveAudioBridge } from './audio/SynthwaveAudioBridge';
import { DevicesModal } from './components/DevicesModal';
import { MainMenu } from './components/MainMenu';
import { OfflineIndicator } from './components/PWAInstallButton';
import { RideScreen } from './components/RideScreen';
import { RideSummaryModal } from './components/RideSummaryModal';
import { SavedRidesModal } from './components/SavedRidesModal';
import { SettingsModal } from './components/SettingsModal';
import { WorkoutBuilderModal } from './components/WorkoutBuilderModal';
import { WorkoutLibrary } from './components/WorkoutLibrary';
import { useAppStore } from './store/useAppStore';

export default function App() {
  const screen = useAppStore((s) => s.screen);
  const activeModal = useAppStore((s) => s.activeModal);
  const textScale = useAppStore((s) => s.textScale);
  const initSession = useAppStore((s) => s.initSession);

  useEffect(() => {
    initSession();
  }, [initSession]);

  useEffect(() => {
    document.documentElement.dataset.textSize = textScale;
  }, [textScale]);

  return (
    <div className="h-screen w-screen overflow-hidden bg-[#060412] text-slate-100">
      <SynthwaveAudioBridge />

      {screen === 'menu' && <MainMenu />}
      {screen === 'library' && <WorkoutLibrary />}
      {screen === 'ride' && <RideScreen />}

      {activeModal === 'devices' && <DevicesModal />}
      {(activeModal === 'settings' || activeModal === 'routes') && <SettingsModal />}
      {activeModal === 'summary' && <RideSummaryModal />}
      {activeModal === 'rides' && <SavedRidesModal />}
      {activeModal === 'builder' && <WorkoutBuilderModal />}

      <OfflineIndicator />
    </div>
  );
}
