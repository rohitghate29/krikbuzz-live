type RecognitionEvent = { results: { 0: { 0: { transcript: string } } } }
type Recognition = {
  lang: string
  onresult: (event: RecognitionEvent) => void
  onerror: (event: { error: string }) => void
  onend: () => void
  start(): void
  abort(): void
}
type VoiceWindow = { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }

const { SpeechRecognition, webkitSpeechRecognition } = window as unknown as VoiceWindow
const Recognizer = SpeechRecognition ?? webkitSpeechRecognition
export const canListen = Boolean(Recognizer)

const PROBLEMS: Record<string, string> = {
  'not-allowed': 'The microphone is blocked. Allow it for this site in your browser settings.',
  'audio-capture': 'No microphone was found.',
  'no-speech': 'I did not hear anything. Try again.',
  network: 'Voice needs a connection. Type your question instead.',
}

/** Listens for one question. Resolves to null if the fan stops it, and rejects with a message to show. */
export function listen() {
  const recognition = new Recognizer!()
  recognition.lang = 'en-IN'
  const heard = new Promise<string | null>((resolve, reject) => {
    recognition.onresult = (event) => resolve(event.results[0][0].transcript)
    recognition.onerror = ({ error }) =>
      error === 'aborted' ? resolve(null) : reject(new Error(PROBLEMS[error] ?? 'Voice did not work. Type your question instead.'))
    recognition.onend = () => resolve(null)
  })
  recognition.start()
  return { heard, stop: () => recognition.abort() }
}

export function speak(text: string) {
  if (!('speechSynthesis' in window)) return
  speechSynthesis.cancel()
  // "45/3" would be read as a fraction or a date.
  const utterance = new SpeechSynthesisUtterance(text.replace(/(\d+)\/(\d+)/g, '$1 for $2'))
  utterance.lang = 'en-IN'
  speechSynthesis.speak(utterance)
}
