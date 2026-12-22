/**
 * Permit to Work catalogue: the document layout and the built-in compliance checklist for every permit type.
 * Types match the "Permit type" options in shared/registers.json. Where the company has a controlled paper form
 * (public/downloads/work-permits), the built-in checklist follows that form's compliance statement.
 */

export const HAZARD_OPTIONS = [
  'Fall from height', 'Falling objects', 'Fire or explosion', 'Electric shock', 'Toxic or low-oxygen air',
  'Cave-in or collapse', 'Moving vehicles or plant', 'Suspended load', 'Hot surfaces and sparks', 'Noise',
  'Dust or fumes', 'Manual handling', 'Slips and trips', 'Underground services', 'Bad weather', 'Stored energy',
]

export const PPE_OPTIONS = [
  'Safety helmet', 'Safety shoes', 'Reflective vest', 'Hand gloves', 'Safety goggles', 'Face shield',
  'Full body harness', 'Ear protection', 'Dust mask or respirator', 'Breathing apparatus', 'Welding shield and apron',
  'Electrical insulated gloves', 'Fire-resistant clothing',
]

export const ISOLATION_KINDS = ['Electrical', 'Mechanical', 'Pipeline / process', 'Other']

/** Safe atmosphere limits shown on the document and used to pass or fail a gas test. */
export const GAS_LIMITS = {
  o2: { label: 'Oxygen (O₂)', unit: '%', min: 19.5, max: 23.5 },
  lel: { label: 'Flammable gas (LEL)', unit: '%', max: 10 },
  h2s: { label: 'Hydrogen sulphide (H₂S)', unit: 'ppm', max: 10 },
  co: { label: 'Carbon monoxide (CO)', unit: 'ppm', max: 25 },
}

const NIGHT = 'Night work precautions'
const nightWork = [
  { section: NIGHT, text: 'General area and task lighting is provided and secured properly.' },
  { section: NIGHT, text: 'An emergency vehicle and driver are available on standby.' },
  { section: NIGHT, text: 'Non-compliances found at the workplace are closed before night work starts.' },
  { section: NIGHT, text: 'Continuous supervision is available for the night work.' },
]

const items = (section, list) => list.map((entry) => (typeof entry === 'string'
  ? { section, text: entry, mandatory: false }
  : { section, mandatory: false, ...entry }))

export const PERMIT_TYPES = [
  {
    type: 'General work',
    title: 'General Work Permit',
    sourceForm: 'CG-ORG-SFT-P-01-00',
    gasTest: false, isolation: false,
    hazards: ['Manual handling', 'Slips and trips', 'Moving vehicles or plant'],
    ppe: ['Safety helmet', 'Safety shoes', 'Hand gloves', 'Reflective vest'],
    fields: [
      { key: 'workKind', label: 'Type of work', kind: 'text', placeholder: 'e.g. Carpentry, civil work at ground level' },
    ],
    checklist: [
      ...items('General', [
        { text: 'Material is segregated and kept in its allocated space. Housekeeping is checked daily and safe access is kept at all workplaces.', mandatory: true },
        { text: 'Only electricians do electrical work. Cables run at 2 m height, not on the ground. Fuses are of the correct rating and handled with fuse pullers.', mandatory: true },
        { text: 'Construction power is given through a 30 mA ELCB with proper earthing. Connections use two or three pin industrial sockets.', mandatory: true },
        'Power cables are inspected every week. Persons grinding or drilling wear safety goggles. Portable power tools are checked daily by the electrician.',
        'Manual loads do not exceed 55 kg for men and 30 kg for women. Material is checked for oil and dust before lifting.',
        { text: 'The material route is clear of obstructions. Safety shoes and hand gloves are provided and the supervisor makes sure they are used.', mandatory: true },
      ]),
      ...items('Carpentry', [
        'All tools are inspected daily.',
        'Wooden blocks and battens are kept well supported to prevent falls.',
        'Wood sawdust is removed daily.',
        'Persons nailing or hammering wear safety goggles.',
      ]),
      ...items('Civil work at ground level', [
        { text: 'All persons wear safety shoes, hand gloves and helmet.', mandatory: true },
        'Persons breaking stone wear safety goggles.',
        'Bricks are stacked no higher than 2 m.',
        'The concrete mixer is securely guarded.',
        'The diesel pump is securely guarded.',
        'The compacting machine is securely guarded.',
        'The DG set has an enclosure. The operator works on it only after switching it off.',
        'Only authorised persons operate the DG set.',
        'A helper (cleaner) is provided for each truck, tractor or other vehicle.',
        'The helper guides the driver while reversing.',
        'For asphalt work, all flammable material is removed from the bitumen heating area.',
        'Persons doing shuttering work wear safety goggles.',
      ]),
    ],
  },
  {
    type: 'Hot work',
    title: 'Hot Work Permit',
    sourceForm: '',
    gasTest: true, isolation: false,
    hazards: ['Fire or explosion', 'Hot surfaces and sparks', 'Dust or fumes'],
    ppe: ['Safety helmet', 'Safety shoes', 'Welding shield and apron', 'Hand gloves', 'Fire-resistant clothing'],
    fields: [
      { key: 'hotWorkKind', label: 'Type of hot work', kind: 'select', options: ['Welding', 'Gas cutting', 'Grinding', 'Brazing or soldering', 'Other'] },
      { key: 'fireWatcher', label: 'Fire watcher', kind: 'text', placeholder: 'Name of the trained fire watcher', required: true },
    ],
    checklist: [
      ...items('Before work starts', [
        { text: 'Combustible material within 11 m is removed or covered with fire blankets.', mandatory: true },
        { text: 'A fire extinguisher (DCP or CO₂) is ready at the work spot.', mandatory: true },
        { text: 'A trained fire watcher stays during the work and for 30 minutes after it ends.', mandatory: true },
        { text: 'Gas cylinders are upright and chained, with flashback arrestors on the regulator and the torch.', mandatory: true },
        { text: 'The welding machine is earthed. Cables and holders are not damaged.', mandatory: true },
        'Floor and wall openings are covered so sparks cannot fall to lower levels.',
        'A flammable gas test is done where needed (see gas test readings).',
        { text: 'Welders wear a face shield, leather gloves, apron and safety shoes.', mandatory: true },
        'Screens protect other people from arc flash.',
        'The area is barricaded with "Hot work in progress" signs.',
        'Fire alarm or sprinkler isolation is agreed with the area in-charge.',
        { text: 'A toolbox talk is done and its record is attached to this permit.', mandatory: true },
      ]),
    ],
  },
  {
    type: 'Confined space',
    title: 'Confined Space Entry Permit',
    sourceForm: 'CG-ORG-SFT-P-08-00',
    gasTest: true, isolation: true,
    hazards: ['Toxic or low-oxygen air', 'Fire or explosion', 'Slips and trips'],
    ppe: ['Safety helmet', 'Safety shoes', 'Full body harness', 'Hand gloves', 'Breathing apparatus'],
    fields: [
      { key: 'standbyPerson', label: 'Standby person at the entry', kind: 'text', placeholder: 'Name of the attendant', required: true },
      { key: 'rescuePlan', label: 'Rescue arrangement', kind: 'textarea', placeholder: 'e.g. Tripod with winch at the manhole, rescue team on call' },
    ],
    checklist: [
      ...items('Before entry', [
        { text: 'The space is mechanically and electrically isolated by competent persons as per the approved procedure.', mandatory: true },
        { text: 'Workers enter only when a supervisor is present.', mandatory: true },
        { text: 'Everyone on the job is briefed about the hazards of the work.', mandatory: true },
        { text: 'Oxygen is checked and is above 19.5 % before anyone enters.', mandatory: true },
        'If oxygen is below 19.5 %, breathing apparatus and all other precautions are in place.',
        { text: 'Ventilation is enough: at least 6 air changes an hour and air speed of 30 m a minute.', mandatory: true },
        'If not, forced ventilation (blower or draught fan) is arranged.',
        { text: 'A standby person at the entry keeps a log of everyone going in and out.', mandatory: true },
        { text: 'Toxic and flammable gases are tested and within safe limits (see gas test readings).', mandatory: true },
        'Rescue equipment (tripod, winch and lifeline) is ready at the entry.',
      ]),
    ],
  },
  {
    type: 'Work at height',
    title: 'Work at Height Permit',
    sourceForm: 'CG-ORG-SFT-P-03-00',
    gasTest: false, isolation: false,
    hazards: ['Fall from height', 'Falling objects'],
    ppe: ['Safety helmet', 'Safety shoes', 'Full body harness', 'Hand gloves'],
    fields: [
      { key: 'workingHeight', label: 'Working height', kind: 'text', placeholder: 'e.g. 22 m' },
      {
        key: 'systems', label: 'Systems used', kind: 'multi',
        options: ['Elevated work platform (scissor lift)', 'Roof or ladder anchor points', 'Ropes and harness', 'Step ladder', 'Scaffold platform', 'Edge protection', 'Mobile scaffold', 'Safety net'],
      },
    ],
    checklist: [
      ...items('Work at height', [
        { text: 'Only medically fit persons are engaged, and the list is available.', mandatory: true },
        { text: 'Job hazards are explained to everyone in a toolbox talk.', mandatory: true },
        'Ladders are inspected before use.',
        'Ladders are supported, levelled and tied at the top and bottom (for access only).',
        'The ladder base is at least ¼ of the ladder length from the support, and the ladder has non-slip feet.',
        { text: 'Scaffolds and platforms are inspected for stability, secured flooring and guardrails. Floor openings are covered or guarded.', mandatory: true },
        'The scaffold, boom lift or scissor lift platform is loaded within its safe working load.',
        { text: 'The work area is cordoned off with warning signs, and housekeeping is done.', mandatory: true },
        'A person is assigned to warn of floor openings and other hazards.',
        'Tools and other equipment are stored safely.',
        { text: 'The area below is cleared before work starts.', mandatory: true },
        'Proper equipment is provided.',
        { text: 'Harness lanyards are anchored to an independent rigid point.', mandatory: true },
        'A lifeline with rope grab or fall arrester is provided.',
        { text: 'A full body harness is used by everyone working at height.', mandatory: true },
        'A safety net is provided, not less than 5 m from the work area.',
        'Electrical cables, welding hoses and air hoses are secured and laid without obstruction.',
        'Full body harness and other PPE are used by everyone working at height.',
      ]),
      ...nightWork.map((entry) => ({ ...entry, mandatory: false })),
    ],
  },
  {
    type: 'Electrical',
    title: 'Electrical Work Permit (LOTO)',
    sourceForm: 'CG-ORG-SFT-P-05-00',
    gasTest: false, isolation: true,
    hazards: ['Electric shock', 'Fire or explosion', 'Stored energy'],
    ppe: ['Safety helmet', 'Safety shoes', 'Electrical insulated gloves', 'Face shield'],
    fields: [
      { key: 'voltage', label: 'Voltage level', kind: 'select', options: ['LT (up to 1 kV)', 'HT (above 1 kV)'] },
      { key: 'circuit', label: 'Equipment or circuit', kind: 'text', placeholder: 'e.g. DB-3 at Block C, level 4' },
    ],
    checklist: [
      ...items('Electrical safety', [
        { text: 'The electrician doing the work holds a valid wireman licence.', mandatory: true },
        'Electricians on the job were trained in rescue and resuscitation in the last 3 months.',
        'The existing electrical drawing is understood before maintenance work.',
        'Circuit breakers (RCCB, ELCB, MCCB) are tested before work.',
        { text: 'The isolator or breaker is switched OFF and fuses are removed before work starts.', mandatory: true },
        'Incoming and outgoing cables are shorted and earthed before work starts.',
        { text: 'Lock out and tag out is in place.', mandatory: true },
        { text: 'A "Danger — men at work — do not switch ON" tag is on the breaker or isolator.', mandatory: true },
        { text: 'The cable or equipment is tested dead with a voltmeter (LT only).', mandatory: true },
        { text: 'Electrical tools and equipment are insulated and checked.', mandatory: true },
        'For work on live systems, a buddy is provided.',
        'Daily housekeeping is done. Combustible and unwanted material is cleared from the work area.',
        'All electrical equipment has a valid health tag.',
        'The electrical work checklist inspection is done and attached to this permit.',
        'During a megger test, the other end of the cable is guarded by a responsible person.',
        'Fuses are removed with the correct fuse puller and the supply is isolated.',
        'The electrician wears a face shield and insulated gloves while removing fuses.',
        'Cables and cords of portable tools are checked for cracks, cuts and poor joints.',
        'Rings, watches, chains and bracelets are removed before work.',
        'A separate height work permit is taken if the work is at height.',
      ]),
      ...nightWork.map((entry) => ({ ...entry, mandatory: false })),
    ],
  },
  {
    type: 'Excavation',
    title: 'Excavation Work Permit',
    sourceForm: 'CG-ORG-SFT-P-04-00',
    gasTest: false, isolation: false,
    hazards: ['Cave-in or collapse', 'Underground services', 'Moving vehicles or plant', 'Fall from height'],
    ppe: ['Safety helmet', 'Safety shoes', 'Reflective vest', 'Hand gloves'],
    fields: [
      { key: 'excavationReason', label: 'Reason for excavation', kind: 'text' },
      { key: 'excavationSize', label: 'Size (L × B × D)', kind: 'text', placeholder: 'e.g. 12 m × 3 m × 2.5 m' },
      { key: 'excavationMethod', label: 'Type of excavation', kind: 'select', options: ['Manual', 'Mechanical'] },
    ],
    checklist: [
      ...items('Excavation', [
        { text: 'The excavation has safe access and exit.', mandatory: true },
        { text: 'The slope suited to the soil is kept.', mandatory: true },
        'A safe shoring method is used for support.',
        { text: 'Excavated material is dumped at least 2 m away from the edge.', mandatory: true },
        'The excavated edge is free from loose material.',
        { text: 'The excavation has a barricade with safety signboards.', mandatory: true },
        'The barricade and signs are visible at night.',
        { text: 'Underground services (water, electrical, telephone lines) are identified and protected from damage.', mandatory: true },
        'Sidewalls are free from cracks and undercuts.',
        'A banksman guides dump truck drivers and knows the duties.',
        'Dump trucks are parked well away from the sidewall edges.',
        'Stopper blocks stop vehicles coming too close to the edge.',
        'Enough lighting is available all around the excavation.',
        'The excavation is checked regularly, and after every rain or storm, by a responsible person.',
        'Equipment in and around the excavation is operated safely.',
        'A dewatering pump is in place and in good condition.',
        'Electrical power is taken from a DG or supply approved by the engineer.',
        { text: 'PPE with reflective vests is provided to all workers.', mandatory: true },
        { text: 'A toolbox talk is done and its record is attached to this permit.', mandatory: true },
      ]),
    ],
  },
  {
    type: 'Lifting',
    title: 'Lifting Work Permit',
    sourceForm: 'CG-ORG-SFT-P-02-00',
    gasTest: false, isolation: false,
    hazards: ['Suspended load', 'Moving vehicles or plant', 'Falling objects', 'Bad weather'],
    ppe: ['Safety helmet', 'Safety shoes', 'Reflective vest', 'Hand gloves'],
    fields: [
      { key: 'craneType', label: 'Type of crane', kind: 'select', options: ['Tower crane', 'F15 / pick and carry', 'Telescopic boom', 'Fixed boom', 'Hydra crane', 'Other'] },
      { key: 'loadDetails', label: 'Material to be lifted', kind: 'text' },
      { key: 'loadWeight', label: 'Weight and size (L × B × W)', kind: 'text', placeholder: 'e.g. 2.4 t · 6 m × 1.2 m × 0.6 m' },
    ],
    checklist: [
      ...items('Lifting', [
        { text: 'Lifting equipment documents are verified (TPI, RC, insurance, pollution).', mandatory: true },
        'The stacked load is stable before loading or lifting.',
        { text: 'Crane safety devices (overload indicator, limit switch, warning lamp with horn, brakes) work and were checked before use.', mandatory: true },
        { text: 'Weather is acceptable: no rain, no lightning, no other bad conditions.', mandatory: true },
        { text: 'The lifting area is cordoned off and sign boards are displayed.', mandatory: true },
        'The loading and handling team is briefed on job safety and the handling method.',
        'After loading, the load is tied and secured against toppling and falling.',
        'The load does not project beyond the trailer and the trailer is not overloaded.',
        { text: 'The ground is well compacted and firm enough for crane placement.', mandatory: true },
        { text: 'The signalman and operator are trained and authorised.', mandatory: true },
        { text: 'The crane is certified by a competent authority before use.', mandatory: true },
        'The operator and signalman are trained by the crane maker and hold an operation certificate.',
        { text: 'The lifting machine is in good condition.', mandatory: true },
        { text: 'PPE with reflective vests is provided to all workers.', mandatory: true },
        { text: 'A toolbox talk is done and its record is attached to this permit.', mandatory: true },
        'An inspection checklist is available for the equipment and machinery used.',
      ]),
      ...nightWork.map((entry) => ({ ...entry, mandatory: false })),
    ],
  },
  {
    type: 'Cold work',
    title: 'Cold Work Permit',
    sourceForm: '',
    gasTest: false, isolation: false,
    hazards: ['Manual handling', 'Slips and trips'],
    ppe: ['Safety helmet', 'Safety shoes', 'Hand gloves'],
    fields: [],
    checklist: [
      ...items('Cold work', [
        { text: 'Job hazards are explained to everyone in a toolbox talk.', mandatory: true },
        { text: 'The work area is cordoned off with signs.', mandatory: true },
        { text: 'Tools and equipment are inspected and in good condition.', mandatory: true },
        { text: 'The required PPE is worn by everyone on the job.', mandatory: true },
        'Equipment or lines are depressurised, drained and isolated where needed.',
        'Housekeeping is done and access is clear.',
        'No hot work or spark-making tools are used.',
        'Emergency contacts and first aid are available.',
      ]),
    ],
  },
]

const byType = new Map(PERMIT_TYPES.map((definition) => [definition.type, definition]))

export const DEFAULT_PERMIT_TYPE = 'General work'

export function permitTypeDefinition(type) {
  return byType.get(type) ?? null
}

export function isPermitType(type) {
  return byType.has(type)
}

export function builtInChecklist(type) {
  return (permitTypeDefinition(type)?.checklist ?? []).map((item) => ({ section: item.section ?? '', text: item.text, mandatory: Boolean(item.mandatory) }))
}

/** What the browser needs to show and fill in a permit of this type. */
export function publicTypeDefinition(type) {
  const definition = permitTypeDefinition(type) ?? permitTypeDefinition(DEFAULT_PERMIT_TYPE)
  return {
    type: definition.type, title: definition.title, sourceForm: definition.sourceForm,
    gasTest: definition.gasTest, isolation: definition.isolation, fields: definition.fields,
    suggestedHazards: definition.hazards, suggestedPpe: definition.ppe,
  }
}

/** Lower-case words only, so "Fire extinguisher is ready." and "fire extinguisher is ready" count as the same item. */
export function normalizeItemText(text) {
  return String(text ?? '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}
