"use client";
/** Speech in and out, with the browser's own Web Speech API. Nothing here can order: heard text is sent as an ordinary chat message. */
import { useCallback, useEffect, useRef, useState } from "react";
import { languageOf, pickVoice, speakable, type SpeechLang } from "./speech";

/** TypeScript's DOM types have the events but not the recogniser itself. */
interface Recogniser {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number;
  onresult: ((e: SpeechRecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
}
type RecogniserClass = new () => Recogniser;

function recogniserClass(): RecogniserClass | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as { SpeechRecognition?: RecogniserClass; webkitSpeechRecognition?: RecogniserClass };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}
const speaker = () => (typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : undefined);

const ERRORS: Record<string, string> = {
  "not-allowed": "Microphone access is blocked. Allow it in your browser's site settings.",
  "service-not-allowed": "Voice input is turned off in this browser.",
  "audio-capture": "No microphone was found.",
  "no-speech": "I didn't hear anything. Tap the microphone and try again.",
  network: "Voice input could not reach the speech service. Try again, or use Chrome, Edge or Safari.",
  "language-not-supported": "This browser cannot recognise that language.",
};

interface Settings { /** Unset until the user chooses. Using the microphone turns it on. */ aloud?: boolean; lang: SpeechLang }
const KEY = "genie-voice";

function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Settings> | null;
    return { aloud: typeof s?.aloud === "boolean" ? s.aloud : undefined, lang: s?.lang === "hi-IN" ? "hi-IN" : "en-IN" };
  } catch {
    return { lang: "en-IN" };
  }
}

/** `onHeard` gets the words when the user stops talking. `complete` is false when recognition broke off halfway. */
export function useVoice(onHeard: (text: string, complete: boolean) => void) {
  const [settings, setSettings] = useState(loadSettings);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [notice, setNotice] = useState("");
  const active = useRef<Recogniser | null>(null);
  const heard = useRef(onHeard);
  heard.current = onHeard;
  const current = useRef(settings);

  const change = useCallback((s: Partial<Settings>) => {
    current.current = { ...current.current, ...s };
    setSettings(current.current);
    try { localStorage.setItem(KEY, JSON.stringify(current.current)); } catch { /* the choice just will not survive a reload */ }
  }, []);

  /** Stops talking and listening, and drops anything half heard. */
  const hush = useCallback(() => {
    speaker()?.cancel();
    const r = active.current;
    active.current = null;
    r?.abort();
    setListening(false);
    setInterim("");
  }, []);

  useEffect(() => {
    speaker()?.getVoices(); // the list loads in the background after the first request
    return hush;
  }, [hush]);

  const listen = useCallback(() => {
    const Recogniser = recogniserClass();
    if (!Recogniser) return;
    if (active.current) return active.current.stop(); // a second tap means "I'm done"
    hush(); // the microphone must never hear Genie asking for a yes
    setNotice("");
    if (current.current.aloud === undefined) change({ aloud: true });
    // Safari on iPhone only speaks later if it has spoken during a tap.
    if (current.current.aloud) speaker()?.speak(new SpeechSynthesisUtterance(""));

    const r = new Recogniser();
    Object.assign(r, { lang: current.current.lang, interimResults: true, continuous: false, maxAlternatives: 1 });
    let text = "";
    let complete = false;
    r.onresult = (e) => {
      if (active.current !== r) return;
      const results = Array.from(e.results);
      text = results.map((x) => x[0]?.transcript ?? "").join(" ").replace(/\s+/g, " ").trim();
      complete = results.every((x) => x.isFinal);
      setInterim(text);
    };
    r.onerror = (e) => {
      if (active.current !== r || e.error === "aborted") return;
      complete = false;
      setNotice(ERRORS[e.error] ?? "Voice input stopped unexpectedly. Please try again.");
    };
    r.onend = () => {
      if (active.current !== r) return;
      active.current = null;
      setListening(false);
      setInterim("");
      if (text) heard.current(text, complete);
    };
    active.current = r;
    try {
      r.start();
      setListening(true);
    } catch {
      active.current = null;
      setNotice("Voice input could not start. Please try again.");
    }
  }, [change, hush]);

  /** Reads a reply aloud, if the user wants that. */
  const speak = useCallback((text: string) => {
    const s = speaker();
    if (!s || !current.current.aloud || active.current) return;
    s.cancel();
    const lang = languageOf(text, current.current.lang);
    const voices = s.getVoices();
    const voice = pickVoice(voices, lang);
    if (!voice && voices.length && lang !== current.current.lang) return setNotice("This device has no Hindi voice, so the reply was not read aloud.");
    for (const sentence of speakable(text)) {
      const u = new SpeechSynthesisUtterance(sentence);
      u.lang = voice?.lang.replace("_", "-") ?? lang;
      if (voice) u.voice = voice;
      s.speak(u);
    }
  }, []);

  const setAloud = useCallback((aloud: boolean) => { if (!aloud) speaker()?.cancel(); change({ aloud }); }, [change]);
  const setLang = useCallback((lang: SpeechLang) => { hush(); setNotice(""); change({ lang }); }, [change, hush]);

  return {
    canListen: !!recogniserClass(), canSpeak: !!speaker(), listening, interim, notice, lang: settings.lang, aloud: !!settings.aloud,
    listen, hush, speak, setAloud, setLang,
  };
}
