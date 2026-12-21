import { ipcMain, type IpcMainEvent } from 'electron'
import { CHANNELS } from '../../shared/ipc'
import { liveDirector } from '../live-director/director'
import {
  sendLiveDirectorAudio,
  sendLiveDirectorInterruptAudio,
  sendLiveDirectorPcm,
  sendLiveDirectorSnapshot,
  showLiveDirectorWindow
} from '../live-director-window'
import type { DirectorMode } from '../../shared/live-director'

let subscribed = false

export function registerLiveDirectorHandlers(): void {
  if (!subscribed) {
    subscribed = true
    liveDirector.subscribeSnapshot((snap) => sendLiveDirectorSnapshot(snap))
    liveDirector.subscribeAudio((reply) => sendLiveDirectorAudio(reply))
    liveDirector.subscribePcm((chunk) => sendLiveDirectorPcm(chunk))
    liveDirector.subscribeInterrupt(() => sendLiveDirectorInterruptAudio())
  }

  ipcMain.handle(CHANNELS.openLiveDirectorWindow, () => {
    showLiveDirectorWindow()
  })

  ipcMain.handle(CHANNELS.liveDirectorGetSnapshot, () => liveDirector.getSnapshot())
  ipcMain.handle(CHANNELS.liveDirectorStart, () => liveDirector.start())
  ipcMain.handle(CHANNELS.liveDirectorStop, () => liveDirector.stop())
  ipcMain.handle(CHANNELS.liveDirectorSetMode, (_, mode: DirectorMode) =>
    liveDirector.setMode(mode === 'gemini' ? 'gemini' : 'diy')
  )
  ipcMain.handle(CHANNELS.liveDirectorSelectTarget, (_, targetId: string) =>
    liveDirector.selectTarget(String(targetId ?? ''))
  )
  ipcMain.handle(CHANNELS.liveDirectorNewMightyThread, (_, title?: string) =>
    liveDirector.createNewMightyThread(typeof title === 'string' ? title : undefined)
  )
  ipcMain.handle(CHANNELS.liveDirectorNewAgentThread, (_, cwd?: string) =>
    liveDirector.createNewAgentThread(typeof cwd === 'string' ? cwd : undefined)
  )
  ipcMain.handle(CHANNELS.liveDirectorSetVision, (_, enabled: boolean) =>
    liveDirector.setVisionEnabled(enabled === true)
  )
  ipcMain.handle(CHANNELS.liveDirectorSetVoiceReply, (_, enabled: boolean) =>
    liveDirector.setVoiceReplyEnabled(enabled === true)
  )
  ipcMain.handle(CHANNELS.liveDirectorSetScreenControl, (_, enabled: boolean) =>
    liveDirector.setScreenControl(enabled === true)
  )
  ipcMain.handle(CHANNELS.liveDirectorSnapFrame, () => liveDirector.snapFrameNow())
  ipcMain.handle(CHANNELS.liveDirectorCancelQueueItem, (_, id: string) =>
    liveDirector.cancelQueueItem(String(id ?? ''))
  )
  ipcMain.handle(CHANNELS.liveDirectorStopWorker, () => liveDirector.stopWorker())
  ipcMain.handle(CHANNELS.liveDirectorClearFeed, () => liveDirector.clearFeed())

  ipcMain.on(CHANNELS.liveDirectorSpeechStart, () => {
    liveDirector.notifySpeechStart()
  })

  ipcMain.on(CHANNELS.liveDirectorSpeakingDone, () => {
    liveDirector.notifySpeakingDone()
  })

  ipcMain.on(CHANNELS.liveDirectorSubmitAudio, (_: IpcMainEvent, wavBytes: Uint8Array) => {
    void liveDirector.submitAudio(wavBytes)
  })

  ipcMain.on(CHANNELS.liveDirectorSubmitText, (_: IpcMainEvent, text: string) => {
    void liveDirector.submitText(String(text ?? ''))
  })

  ipcMain.on(CHANNELS.liveDirectorSendPcm, (_: IpcMainEvent, pcm16k: Uint8Array) => {
    liveDirector.sendPcmAudio(pcm16k)
  })
}
