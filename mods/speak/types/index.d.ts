export type Playing = string | null

declare module 'claude-code' {
  interface PluginState {
    speak: {
      playing: Playing
      reading: string
    }
  }
}
