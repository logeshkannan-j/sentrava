// Biggie's languages: English, Tamil (script) and Tanglish (Tamil typed in English letters).
// Answers keep record codes, names, statuses, dates and company checklist lines exactly as stored, in English;
// only Biggie's own framing is translated, so a translation can never change what a checklist says.

const TAMIL = /[\u0B80-\u0BFF]/
const TANGLISH = /\b(vanakkam|eppadi|epdi|evlo|evvalavu|ethana|ethanai|enna|ennanu|sollu|sollunga|venum|vendum|iruku|irukku|irukka|irukkaa|panna|pannu|pannunga|pannalaama|pannalama|pannanum|mudiyuma|nalla|seri|sari|illa|illaya|aachu|aagum|aaguma|kaattu|kaatu|yaaru|enga|eppo|theriyuma|podanum|podu|podunga|paakanum|pakkanum|velai|saaram|thotti|mazhai|ulla|irangalaama|aarambikkalaama|thodangalaama|yaar|pannuvaanga|pannuvanga|pannuvaaru|pannalaam|panradhu|panrathu|seyyalaama|seiyalaama|seyyanum|seiyanum|kudunga|kodunga|solunga|theriyala|theriyum|mudiyadhu|mudiyaadhu|vendaam|venaam|edhu|yedhu|edhuku|ethukku|enakku|unga|ungalukku|irukkanum|irukanum|aagudhu|aaguthu|irukkudhu|irukuthu|nadakkudhu|nadakkuthu|mudinjiduchu)\b/i

export const containsTamil = (text) => TAMIL.test(String(text ?? ''))

/** Language of the reply: Tamil script wins, then the language the person chose, then Tanglish words, else English. */
export function detectLanguage(message, requested) {
  if (containsTamil(message)) return 'ta'
  if (requested === 'ta') return 'ta'
  if (requested === 'tanglish') return 'tanglish'
  if (requested === 'en') return 'en'
  return TANGLISH.test(String(message ?? '')) ? 'tanglish' : 'en'
}

const PHRASES = {
  before: { en: 'Before you start', ta: 'தொடங்கும் முன்', tanglish: 'Start panradhukku munnaadi' },
  controls: { en: 'While the work goes on', ta: 'வேலை நடக்கும்போது', tanglish: 'Velai nadakkum bodhu' },
  stopWork: { en: 'Stop the work if', ta: 'இவற்றில் ஏதேனும் இருந்தால் வேலையை நிறுத்துங்கள்', tanglish: 'Idhula edhavadhu irundha velaiya niruthunga' },
  ppe: { en: 'PPE', ta: 'தேவையான பாதுகாப்பு உபகரணங்கள் (PPE)', tanglish: 'PPE venum' },
  permit: { en: 'Permit', ta: 'தேவையான அனுமதி', tanglish: 'Permit' },
  source: { en: 'Source', ta: 'ஆதாரம்', tanglish: 'Source' },
  goodPractice: { en: 'Good practice', ta: 'நல்ல நடைமுறை', tanglish: 'Nalla practice' },
  safetyFirst: {
    en: 'The permit and your supervisor’s instructions come first.',
    ta: 'அனுமதிச் சீட்டும் உங்கள் மேற்பார்வையாளரின் அறிவுறுத்தல்களும் எப்போதும் முதன்மையானவை.',
    tanglish: 'Permit-um unga supervisor sollradhum dhaan eppavum mudhalla.',
  },
  englishLines: {
    en: '',
    ta: 'சரிபார்ப்பு வரிகள் நிறுவனப் படிவத்தில் உள்ளபடியே ஆங்கிலத்தில் காட்டப்பட்டுள்ளன.',
    tanglish: 'Checklist lines company form-la irukkura maadhiriye English-la irukku.',
  },
  nextStep: { en: 'Next step', ta: 'அடுத்த படி', tanglish: 'Adutha step' },
  steps: { en: 'Steps, in order', ta: 'படிகள், வரிசைப்படி', tanglish: 'Steps, order-a' },
  doneBy: { en: 'Done by', ta: 'செய்பவர்', tanglish: 'Yaar pannalaam' },
  needs: { en: 'Needs', ta: 'தேவை', tanglish: 'Venum' },
  confirms: { en: 'Confirms', ta: 'உறுதி செய்ய வேண்டியது', tanglish: 'Confirm pannanum' },
  checked: { en: 'Records checked', ta: 'சரிபார்த்த பதிவுகள்', tanglish: 'Check panna records' },
}

export function phrase(key, lang = 'en') {
  const entry = PHRASES[key]
  if (!entry) return key
  return entry[lang] ?? entry.en
}

/** "…and 4 more on the permit checklist." */
export function moreLine(count, lang = 'en', where = 'checklist') {
  if (count <= 0) return ''
  if (lang === 'ta') return `…மேலும் ${count} வரிகள் ${where === 'checklist' ? 'அனுமதி சரிபார்ப்புப் பட்டியலில்' : 'உள்ளன'}.`
  if (lang === 'tanglish') return `…innum ${count} lines ${where === 'checklist' ? 'permit checklist-la' : 'irukku'}.`
  return `…and ${count} more ${where === 'checklist' ? 'on the permit checklist' : ''}`.trimEnd() + '.'
}

export function roleCannotSee(roleLabel, registerLabel, lang = 'en') {
  const role = roleLabel || 'Your role'
  if (lang === 'ta') return `உங்கள் பணிநிலைக்கு (${role}) ${registerLabel} பதிவேட்டைப் பார்க்க அனுமதி இல்லை, அதனால் அதிலிருந்து எண்களைத் தர முடியாது. அணுகல் தேவைப்பட்டால் உங்கள் Organization Admin-இடம் கேளுங்கள்.`
  if (lang === 'tanglish') return `Unga role (${role})-ku ${registerLabel} register paakka access illa, adhanaala adhula irundhu figures solla mudiyaadhu. Access venumna Organization Admin kitta kelunga.`
  return `Your role (${role}) does not have access to the ${registerLabel} register, so I can't give figures from it. Ask your Organization Admin if you need access.`
}

export function roleCannotCreate(roleLabel, registerLabel, lang = 'en') {
  const role = roleLabel || 'Your role'
  if (lang === 'ta') return `உங்கள் பணிநிலை (${role}) ${registerLabel} பதிவுகளை உருவாக்க முடியாது. பொறுப்பான துறையில் உள்ள ஒருவரிடம் அல்லது Organization Admin-இடம் பதிவு செய்யச் சொல்லுங்கள்.`
  if (lang === 'tanglish') return `Unga role (${role}) ${registerLabel} records create panna mudiyaadhu. Responsible department-la irukkuravanga illa Organization Admin kitta raise panna sollunga.`
  return `Your role (${role}) cannot create ${registerLabel} records. Ask a colleague in the responsible department, or an organization administrator, to raise it.`
}
