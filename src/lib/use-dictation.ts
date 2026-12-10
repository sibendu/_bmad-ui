import { useEffect, useRef, useState } from "react"

type RecognitionResult = {
  readonly isFinal: boolean
  readonly 0: { transcript: string }
}

type Recognition = {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((event: { resultIndex: number; results: ArrayLike<RecognitionResult> }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition
  webkitSpeechRecognition?: new () => Recognition
}

export function useDictation(onTranscript: (text: string) => void) {
  const speechWindow = typeof window === "undefined" ? undefined : (window as SpeechWindow)
  const SpeechRecognition = speechWindow?.SpeechRecognition ?? speechWindow?.webkitSpeechRecognition
  const active = useRef<Recognition | null>(null)
  const [status, setStatus] = useState<"idle" | "listening" | "stopping">("idle")
  const [interim, setInterim] = useState("")
  const [error, setError] = useState("")

  useEffect(
    () => () => {
      const recognition = active.current
      active.current = null
      recognition?.abort()
    },
    []
  )

  function toggle() {
    if (active.current) {
      setStatus("stopping")
      active.current.stop()
      return
    }
    if (!SpeechRecognition) return

    setError("")
    setInterim("")
    const recognition = new SpeechRecognition()
    recognition.continuous = true
    recognition.interimResults = true
    recognition.lang = navigator.language
    recognition.onresult = ({ resultIndex, results }) => {
      if (active.current !== recognition) return
      const final = []
      const partial = []
      for (let index = resultIndex; index < results.length; index++) {
        const result = results[index]
        const transcript = result[0].transcript.trim()
        if (result.isFinal) final.push(transcript)
        else partial.push(transcript)
      }
      const text = final.join(" ").trim()
      if (text) onTranscript(text)
      setInterim(partial.join(" "))
    }
    recognition.onerror = ({ error: reason }) => {
      if (active.current !== recognition) return
      active.current = null
      setStatus("idle")
      setInterim("")
      setError(
        reason === "not-allowed" || reason === "service-not-allowed"
          ? "Microphone access is unavailable. Check your browser permissions or type your message."
          : reason === "no-speech"
            ? "No speech detected. Try the microphone again or type your message."
            : "Dictation stopped. Try the microphone again or type your message."
      )
    }
    recognition.onend = () => {
      if (active.current !== recognition) return
      active.current = null
      setStatus("idle")
      setInterim("")
    }
    active.current = recognition
    setStatus("listening")
    try {
      recognition.start()
    } catch {
      active.current = null
      setStatus("idle")
      setError("The microphone could not start. You can still type your message.")
    }
  }

  return { supported: Boolean(SpeechRecognition), status, interim, error, toggle }
}
