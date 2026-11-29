/**
 * Section 32.3: all user-facing copy lives here so the app can be localised
 * without touching components. English only in v1, by design.
 */
export const strings = {
  app: {
    name: "Open Interview",
    oneLine:
      "An open-source, local-first AI interviewer with structured interviews and evidence-backed reports.",
  },
  nav: {
    home: "Home",
    intake: "Rubric",
    interview: "Interview",
    report: "Report",
    settings: "Settings",
    setup: "Setup",
  },
  consent: {
    label:
      "I understand this is an AI interview. My answers and candidate brief may be processed by the selected local or cloud brain. My transcript and report are saved on this device.",
    title: "Before the first question",
    body: "An AI is conducting this interview. A text interview records no audio at all. A voice interview is transcribed by the selected speech service. If you choose a cloud brain, your candidate brief, transcript, rubric context and, in a voice interview, a short delivery summary (pace, energy, hedging) are sent to that provider for the questions and scoring; a local brain keeps them on this device. Your recording is never kept. Your transcript and the report are saved on this device so you can read them afterwards, and you can delete them in Settings. Type or say “end the interview” at any time and the app will ask you to confirm.",
    confirm: "I understand",
  },
  status: {
    ready: "Ready when you are",
    starting: "Opening the interview",
    connecting: "Connecting",
    reconnecting: "Reconnecting the microphone",
    listening: "Listening for your answer",
    muted: "Microphone muted",
    thinking: "Thinking",
    speaking: "Speaking",
    error: "Needs attention",
    paused: "Paused",
    ending: "Ending the interview",
    ended: "Interview ended",
  },
  speaker: {
    interviewer: "Interviewer",
    candidate: "You",
    system: "System",
  },
  interview: {
    transcript: "Transcript",
    captions: "Captions",
    timeRemaining: "Time remaining",
    roundTracker: "Interview rounds",
    roundCurrent: "Now",
    roundDone: "Done",
    roundUpcoming: "Upcoming",
    roundNoPlan: "This profile does not define rounds, so the interview follows the rubric's competencies instead.",
    endInterview: "End interview",
    mute: "Mute microphone",
    unmute: "Unmute microphone",
    sendAfterSilence: "Send after silence",
    typeInstead: "Type instead",
    typePlaceholder: "Type your answer and send it",
    send: "Send",
    answerLabel: "Your answer",
    answerHint: "Enter sends your answer. Shift+Enter starts a new line.",
    textModeChip: "Text answers",
    askForHelp:
      "You can interrupt me while I’m speaking. You can also say “repeat the question”, “can you explain that”, or “give me a hint”.",
    voiceFailed: "Speech input is unavailable. Type your answer instead.",
  },
  report: {
    title: "Interview report",
    decisionSupport:
      "Decision support, not a decision. Every score is an estimate from one local model reading one conversation.",
    evidence: "Evidence from the transcript",
    anchor: "Anchor",
    notCovered: "Not covered",
    noReport: "No report yet. Finish an interview to see one.",
  },
  errors: {
    generic: "Something went wrong locally. Nothing left this device.",
  },
} as const;

export function remainingLabel(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.round(milliseconds / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}