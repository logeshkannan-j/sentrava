export type AiLanguage = 'auto' | 'en' | 'ta' | 'tanglish'

/** The reply languages offered in Biggie's chat. "Match my message" answers in the language the question is in. */
export const aiLanguages: Array<{ value: AiLanguage; label: string; short: string }> = [
  { value: 'auto', label: 'Match my message', short: 'Auto' },
  { value: 'en', label: 'English', short: 'English' },
  { value: 'ta', label: 'தமிழ்', short: 'தமிழ்' },
  { value: 'tanglish', label: 'Tanglish', short: 'Tanglish' },
]

/** Everyday questions for Biggie. */
export const savedPrompts: Array<{ label: string; prompt: string; category: string }> = [
  { label: 'Today’s safety briefing', prompt: 'Give me today’s safety briefing', category: 'Briefing' },
  { label: 'Permit status', prompt: 'Show permit status', category: 'Permits' },
  { label: 'Who is on site', prompt: 'Who is on site?', category: 'Workforce' },
  { label: 'Open observations and NCRs', prompt: 'Summarise open observations and NCRs', category: 'Actions' },
  { label: 'Log an observation', prompt: 'Log an observation', category: 'Create' },
  { label: 'இன்றைய பாதுகாப்பு சுருக்கம்', prompt: 'இன்றைய பாதுகாப்பு சுருக்கத்தை கொடு', category: 'தமிழ்' },
  { label: 'Draft a hot work permit', prompt: 'Draft a permit for hot work', category: 'Create' },
  { label: 'PPE stock check', prompt: 'Check PPE stock levels', category: 'Equipment' },
]

/** What Biggie can do, in plain words. */
export const aiCapabilities = [
  'Figures and record lists for the project you are in',
  'Look up permits, NCRs, observations, incidents and PPE',
  'Draft a record for you to check and save',
  'Answers in English, Tamil or Tanglish',
  'Questions by voice, and answers read aloud, where the browser allows',
  'Conversations kept for your account and project',
]
