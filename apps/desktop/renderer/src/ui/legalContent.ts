export type LegalSection = {
  heading: string;
  body: string;
};

export type LegalDocument = {
  title: string;
  updated: string;
  sections: LegalSection[];
};

export const privacyPolicy: LegalDocument = {
  title: "Privacy notice",
  updated: "7 November 2026",
  sections: [
    {
      heading: "Local by default, cloud by choice",
      body: "Audio is captured for one turn and sent to the selected speech-recognition service. The default is the local Whisper service; a workspace may configure a cloud speech provider. The selected reasoning brain decides where the transcript goes: a local Ollama model keeps it on this device, while a cloud brain sends the transcript and rubric context to that provider for questions and scoring. Recordings are never written to disk. The app does not use cookies, analytics, telemetry, or crash uploads.",
    },
    {
      heading: "What is stored",
      body: "Completed transcripts, reports, and the per-stage audit are stored in the app's data directory and encrypted with the operating-system keychain when one is available. Rubrics are stored as owner-only JSON. You can delete everything in Settings, and you can ask the app to drop the transcript and answers when an interview ends.",
    },
    {
      heading: "External providers",
      body: "No external provider is configured by default. A cloud provider is used only when it is explicitly selected as the brain or speech service. The workspace local-only policy is enforced before a cloud provider is used. Routed cloud calls redact obvious identifiers; an explicit cloud brain sends the transcript as-is so scores can quote it, which the Home picker states. The Report's Provider audit shows what handled each stage.",
    },
    {
      heading: "Your choices",
      body: "You choose whether to consent to an AI interview, which microphone and speaker to use, whether captions and the timer are shown, and whether the saved transcript is kept. Microphone access can be revoked in Windows Settings at any time.",
    },
    {
      heading: "Contact",
      body: "The workspace can set a support email. If it does, the Interview and Report screens show it. If it does not, ask your administrator for the support contact.",
    },
  ],
};

export const termsOfUse: LegalDocument = {
  title: "Terms of use",
  updated: "2 November 2026",
  sections: [
    {
      heading: "Decision support, not a decision",
      body: "Scores and summaries are decision support. A person reviews the report against the role. The app does not make hiring, rejection, ranking, or other employment decisions.",
    },
    {
      heading: "Local services",
      body: "The app drives Ollama, whisper.cpp, and Piper when they are installed on this device. Those services and any model weights have their own licenses and system requirements; installing them is the operator's responsibility.",
    },
    {
      heading: "Acceptable use",
      body: "Do not use the app to make automated employment decisions, to process data you are not authorized to process, or in a way that breaks applicable law. The workspace administrator is responsible for notices, retention, and access.",
    },
    {
      heading: "No warranty",
      body: "This build is provided as-is for evaluation. Local models can be wrong, slow, or unavailable. Keep the report and the human review; do not treat a score as a verified fact.",
    },
    {
      heading: "Changes",
      body: "These terms and the privacy notice are versioned with the app. The date above is the version shown in this build.",
    },
  ],
};
