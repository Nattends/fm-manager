import { invoke } from '@tauri-apps/api/core'

export interface FrameCacheInfo {
  totalBytes: number
  frameCount: number
  maxBytes: number
}

/** Informations sur le cache disque des frames zstd décompressées. */
export function frameCacheInfo(): Promise<FrameCacheInfo> {
  return invoke<FrameCacheInfo>('fm_frame_cache_info')
}

/** Vide entièrement le cache disque des frames décompressées. */
export function clearFrameCache(): Promise<void> {
  return invoke<void>('fm_frame_cache_clear')
}
