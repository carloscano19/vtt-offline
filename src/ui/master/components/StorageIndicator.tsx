import React, { useEffect, useState } from 'react';
import { cloudSync, formatStorageBytes, SyncStatus } from '../../../modules/sync/cloudSync';
import { onCloudStorageChanged } from '../../../modules/sync/cloudStorageCleanup';
import { authManager } from '../../../modules/auth/authManager';
import { HardDrive, AlertCircle } from 'lucide-react';
import { CloudStorageCleanupModal } from './CloudStorageCleanupModal';

interface StorageIndicatorProps {
  compact?: boolean;
}

export const StorageIndicator: React.FC<StorageIndicatorProps> = ({ compact = false }) => {
  const [currentUser, setCurrentUser] = useState(authManager.getUser());
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(cloudSync.getStatus());
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [usage, setUsage] = useState({
    usedBytes: 0,
    totalBytes: 1024 * 1024 * 1024,
    percentage: 0
  });

  const updateUsage = () => {
    cloudSync.getStorageUsage().then(setUsage);
  };

  useEffect(() => {
    updateUsage();
    const unbindAuth = authManager.onAuthStateChange((user) => {
      setCurrentUser(user);
      if (user) updateUsage();
    });
    const unbindSync = cloudSync.onStatusChange((status) => {
      setSyncStatus(status);
      updateUsage();
    });
    const unbindCleanup = onCloudStorageChanged(() => {
      updateUsage();
    });
    return () => {
      unbindAuth();
      unbindSync();
      unbindCleanup();
    };
  }, []);

  if (!currentUser) return null;

  if (compact) {
    if (syncStatus.state === 'error' || syncStatus.failedCount > 0) {
      const label =
        syncStatus.failedCount > 0
          ? `${syncStatus.failedCount} sin subir`
          : syncStatus.message || 'Error sync';
      return (
        <div
          className="flex items-center gap-1.5 text-[10px] text-amber-200 select-none py-1 px-2 bg-amber-950/70 rounded border border-amber-600/70 truncate cursor-help"
          title={`Sincronización en la nube: ${syncStatus.message || label}`}
        >
          <AlertCircle className="w-3 h-3 text-amber-400 shrink-0" />
          <span className="truncate font-semibold">{label}</span>
        </div>
      );
    }

    return (
      <div
        className="flex items-center gap-1.5 text-[10px] text-slate-400 select-none py-1 px-2 bg-slate-950/60 rounded border border-slate-800"
        title={`Almacenamiento en la nube: ${formatStorageBytes(usage.usedBytes)} de ${formatStorageBytes(usage.totalBytes)} (${usage.percentage}%)`}
      >
        <HardDrive className="w-3 h-3 text-sky-400 shrink-0" />
        <span className="truncate">
          {formatStorageBytes(usage.usedBytes)} / {formatStorageBytes(usage.totalBytes)} ({usage.percentage}%)
        </span>
        <div className="w-12 bg-slate-800 h-1.5 rounded-full overflow-hidden shrink-0 ml-auto">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              usage.percentage > 85 ? 'bg-rose-500' : usage.percentage > 60 ? 'bg-amber-400' : 'bg-sky-400'
            }`}
            style={{ width: `${Math.max(3, Math.min(100, usage.percentage))}%` }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="p-2 bg-slate-800/60 border border-slate-700/60 rounded-lg space-y-1.5 select-none text-[11px]">
      <div className="flex items-center justify-between gap-1.5 text-slate-300">
        <span className="flex items-center gap-1.5 text-slate-400 min-w-0">
          <HardDrive className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span className="truncate">Almacenamiento nube</span>
        </span>
        <button
          type="button"
          onClick={() => setCleanupOpen(true)}
          className="px-1.5 py-0.5 rounded bg-slate-700/80 hover:bg-sky-700 text-sky-200 hover:text-white text-[10px] font-semibold transition-colors shrink-0 cursor-pointer"
        >
          Ver qué ocupa
        </button>
      </div>
      <div className="flex items-center justify-between text-[10px]">
        <span className="font-semibold text-slate-200">
          {formatStorageBytes(usage.usedBytes)} / {formatStorageBytes(usage.totalBytes)} ({usage.percentage}%)
        </span>
      </div>
      <div className="w-full bg-slate-750 h-1.5 rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-300 ${
            usage.percentage > 85 ? 'bg-rose-500' : usage.percentage > 60 ? 'bg-amber-400' : 'bg-sky-400'
          }`}
          style={{ width: `${Math.max(3, Math.min(100, usage.percentage))}%` }}
        />
      </div>
      {(syncStatus.state === 'error' || syncStatus.failedCount > 0) && (
        <button
          type="button"
          onClick={() => setCleanupOpen(true)}
          className="w-full flex items-center gap-1.5 text-[10px] text-amber-200 py-1 px-2 bg-amber-950/70 hover:bg-amber-900/70 rounded border border-amber-600/70 truncate mt-1.5 cursor-pointer text-left"
          title={syncStatus.message}
        >
          <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span className="truncate font-semibold">
            {syncStatus.failedCount > 0
              ? `${syncStatus.failedCount} sin subir · Ver`
              : syncStatus.message}
          </span>
        </button>
      )}
      <CloudStorageCleanupModal
        isOpen={cleanupOpen}
        onClose={() => setCleanupOpen(false)}
        onDeleted={updateUsage}
      />
    </div>
  );
};
