// SANTRA sample dataset. Local development data only — not a real organization.

export const sampleProjects = [
  ['PR-2026-001', 'Metro Rail Depot', 'Active'],
  ['PR-2026-014', 'North Tunnel Section', 'Active'],
  ['PR-2026-021', 'South Viaduct', 'Planning'],
]

export const projectProfiles = {
  'PR-2026-001': {
    client: 'Chennai Metro Rail Corporation',
    location: 'Koyambedu, Chennai',
    manager: 'Anand R.',
    progress: 68,
    startDate: '2026-03-02',
    endDate: '2027-03-31',
    description: 'Integrated depot, stabling yards, operations control centre and approach viaducts.',
    accent: '#8DB9F0',
  },
  'PR-2026-014': {
    client: 'Chennai Metro Rail Corporation',
    location: 'Madhavaram, Chennai',
    manager: 'Kavya M.',
    progress: 41,
    startDate: '2026-06-15',
    endDate: '2027-08-18',
    description: 'Twin-bore tunnel section, cut-and-cover stations and cross passages.',
    accent: '#438BD8',
  },
  'PR-2026-021': {
    client: 'CMRL Phase II',
    location: 'Guindy, Chennai',
    manager: 'Suresh P.',
    progress: 14,
    startDate: '2026-11-20',
    endDate: '2028-01-12',
    description: 'Elevated viaduct package with precast segmental spans and station piers.',
    accent: '#20A779',
  },
}

// Core records are preserved for backwards compatibility with existing API tests.
export const sampleRecords = [
  ['Projects', 'project', 'Metro Rail Depot', 'PR-2026-001', 'Anand R.', 'Active', '2026-12-31'],
  ['Projects', 'project', 'North Tunnel Section', 'PR-2026-014', 'Kavya M.', 'Active', '2027-08-18'],
  ['Projects', 'project', 'South Viaduct', 'PR-2026-021', 'Suresh P.', 'Planning', '2027-01-12'],
  ['Safety Management', 'permit', 'Crane lifting permit', 'PTW-2026-184', 'Arun Kumar', 'Expiring', '2026-12-16'],
  ['Safety Management', 'permit', 'Electrical isolation', 'PTW-2026-179', 'Meera S.', 'Approved', '2026-12-16'],
  ['Safety Management', 'inspection', 'Height work inspection', 'INS-2026-092', 'David Raj', 'Pending', '2026-12-17'],
  ['Safety Management', 'observation', 'Missing toe board at Level 18', 'OBS-2026-066', 'Civil Zone 2', 'Open', '2026-12-16'],
  ['Safety Management', 'observation', 'Unsecured cable crossing', 'OBS-2026-061', 'MEP Team 4', 'In progress', '2026-12-18'],
  ['Safety Management', 'observation', 'Blocked fire point access', 'OBS-2026-058', 'Logistics', 'Closed', '2026-12-15'],
  ['Workforce', 'worker', 'Arun Kumar', 'WRK-08421', 'Metro Contractors', 'Inside', '2026-12-16'],
  ['Workforce', 'worker', 'Meena Iyer', 'WRK-09118', 'North Infra Ltd.', 'Inside', '2026-12-16'],
  ['Workforce', 'worker', 'Joseph D.', 'WRK-07764', 'East Safety Co.', 'Outside', '2026-12-15'],
  ['Security & Access', 'access', 'North Gate entry', 'GA-001', 'Senthil V.', 'Verified', '2026-12-16'],
  ['Security & Access', 'visitor', 'Visitor pass V-209', 'VIS-0209', 'R. Nair', 'Pending', '2026-12-16'],
  ['Security & Access', 'material', 'Material gate pass', 'MGP-114', 'Vishal Steel', 'Released', '2026-12-16'],
  ['Activities', 'activity', 'Rebar fixing - Tower B', 'ACT-2026-412', 'Civil Zone 2', 'In progress', '2026-12-16'],
  ['Activities', 'activity', 'MEP conduit installation', 'ACT-2026-408', 'MEP Team 4', 'In progress', '2026-12-16'],
  ['Activities', 'activity', 'Road marking', 'ACT-2026-401', 'External Works', 'Complete', '2026-12-15'],
  ['Equipment', 'equipment', 'Tower Crane TC-04', 'EQ-CRN-004', 'Lift Division', 'Certified', '2026-12-20'],
  ['Equipment', 'equipment', 'Mobile Crane MC-11', 'EQ-MC-011', 'Lift Division', 'Due inspection', '2026-12-18'],
  ['Equipment', 'equipment', 'Hydraulic Generator HG-3', 'EQ-HG-003', 'Plant Team', 'Available', '2026-12-16'],
  ['Reports', 'report', 'Weekly safety report', 'RPT-SAF-048', 'Safety Manager', 'Approved', '2026-12-14'],
  ['Reports', 'report', 'Daily progress report', 'RPT-DPR-217', 'Project Control', 'Draft', '2026-12-16'],
  ['Reports', 'report', 'Gate movement summary', 'RPT-GATE-016', 'Security Lead', 'Published', '2026-12-16'],
]

// Extra records enrich every workspace with project-scoped operational data.
// Note: no additional active permits, open observations, inside workers or PR-2026-014 workers
// are seeded, keeping the baseline dashboard invariant stable for the API tests.
const P1 = 'PR-2026-001'
const P2 = 'PR-2026-014'
const P3 = 'PR-2026-021'
const d = (iso, meta = {}, description = '', location = '', priority = 'Medium') => [description, location, priority, meta]

// [module, type, name, ref, owner, status, due, projectId, trade, priority, location, description, meta]
export const extraRecords = [
  // Permits
  ['Permit to Work', 'permit', 'Hot work — welding at Deck 4', 'PTW-2026-201', 'Suresh K.', 'Draft', '2026-12-19', P1, '', 'High', 'Zone A · Deck 4', 'Hot work for steel embed plates with fire watch and 10 m exclusion zone.', { risk: 'High', workParty: 'Steel Structures', validFrom: '2026-12-19 08:00', validTo: '2026-12-19 17:00' }],
  ['Permit to Work', 'permit', 'Confined space entry — Sump 2', 'PTW-2026-196', 'Meera S.', 'Pending approval', '2026-12-18', P1, '', 'Critical', 'Zone C · Sump 2', 'Entry for pump maintenance with gas testing, retrieval tripod and standby attendant.', { risk: 'Critical', workParty: 'MEP Team 4', validFrom: '2026-12-18 07:00', validTo: '2026-12-18 15:00' }],
  ['Permit to Work', 'permit', 'Excavation near Gate 2', 'PTW-2026-171', 'Vikram T.', 'Closed', '2026-12-11', P1, '', 'High', 'Zone B · Gate 2', 'Mechanical excavation for drainage diversion; reinstated and verified.', { risk: 'High', workParty: 'Civil Zone 2' }],
  ['Permit to Work', 'permit', 'Shaft 3 working at height', 'PTW-2026-188', 'Kavya M.', 'Pending approval', '2026-12-18', P2, '', 'High', 'Shaft 3 · Ring 14', 'Platform installation at 22 m with twin lanyard harness system.', { risk: 'High', workParty: 'Tunnelling JV' }],
  ['Permit to Work', 'permit', 'TBM cutterhead inspection', 'PTW-2026-155', 'Ramesh B.', 'Closed', '2026-12-08', P2, '', 'Critical', 'Shaft 2 · TBM', 'Cutterhead intervention under compressed-air isolation.', { risk: 'Critical', workParty: 'Tunnelling JV' }],
  ['Permit to Work', 'permit', 'Pier P-12 formwork stripping', 'PTW-2026-203', 'Suresh P.', 'Draft', '2026-12-22', P3, '', 'Medium', 'Pier P-12', 'Stripping system formwork after curing confirmation.', { risk: 'Medium', workParty: 'Structures' }],

  // Risk assessments and JSA
  ['Risk Assessment', 'risk_assessment', 'Working at height — depot roof', 'RA-2026-041', 'David Raj', 'Approved', '2026-12-22', P1, '', 'High', 'Zone A · Roof', 'Fall-from-height risk assessment for roof sheeting and edge protection.', { risk: 'High', reviewDate: '2027-03-15' }],
  ['Risk Assessment', 'risk_assessment', 'Temporary works — falsework', 'RA-2026-037', 'Anand R.', 'Pending review', '2026-12-19', P1, '', 'High', 'Zone B · Pier 4', 'Falsework loading, foundation bearing and sequence review.', { risk: 'High', reviewDate: '2026-12-30' }],
  ['Risk Assessment', 'risk_assessment', 'Tunnel ingress egress', 'RA-2026-044', 'Kavya M.', 'Approved', '2026-12-28', P2, '', 'Critical', 'Shaft 3', 'Emergency egress and refuge chamber availability assessment.', { risk: 'Critical', reviewDate: '2027-02-01' }],
  ['JSA / HIRA', 'jsa', 'JSA — Crane lift of precast beam', 'JSA-2026-118', 'Lift Division', 'Approved', '2026-12-18', P1, '', 'High', 'Zone B · Laydown', 'Lift plan, exclusion zone, taglines and wind speed hold point.', { risk: 'High', crew: 'Lift crew 2' }],
  ['JSA / HIRA', 'jsa', 'HIRA — Hot work welding', 'JSA-2026-121', 'Steel Structures', 'In review', '2026-12-19', P1, '', 'High', 'Zone A · Deck 4', 'Fire triangle controls, flashback arrestors and fire watch.', { risk: 'High', crew: 'Welders 1' }],
  ['JSA / HIRA', 'jsa', 'JSA — TBM ring build', 'JSA-2026-110', 'Tunnelling JV', 'Approved', '2026-12-20', P2, '', 'Critical', 'Tunnel Drive 1', 'Segment erector swing radius and 12 bar compressed-air controls.', { risk: 'Critical', crew: 'Ring build crew A' }],

  // Inspections
  ['Inspections', 'inspection', 'Edge protection — Deck 4', 'INS-2026-097', 'David Raj', 'Scheduled', '2026-12-19', P1, '', 'High', 'Zone A · Deck 4', 'Inspect guardrails and toe boards after formwork strike.', { score: null }],
  ['Inspections', 'inspection', 'Lifting gear quarterly', 'INS-2026-088', 'Lift Division', 'Completed', '2026-12-12', P1, '', 'Medium', 'Zone B · Laydown', 'Colour-coded sling and shackle inspection.', { score: 96 }],
  ['Inspections', 'inspection', 'Fire extinguisher monthly', 'INS-2026-095', 'Safety Stewards', 'Pending', '2026-12-18', P1, '', 'Medium', 'All zones', 'Monthly extinguisher and hose reel checks.', { score: null }],
  ['Inspections', 'inspection', 'Shaft 3 emergency egress', 'INS-2026-091', 'Kavya M.', 'Scheduled', '2026-12-20', P2, '', 'Critical', 'Shaft 3', 'Verify refuge chamber, signage and lighting.', { score: null }],
  ['Inspections', 'inspection', 'TBM trailing gear electrical', 'INS-2026-084', 'Ramesh B.', 'Completed', '2026-12-10', P2, '', 'High', 'Tunnel Drive 1', 'Thermographic and RCD trip test.', { score: 91 }],

  // Observations (closed only so open counts stay stable in core seed)
  ['Observations', 'observation', 'Housekeeping — scrap timber Zone 3', 'OBS-2026-052', 'Logistics', 'Closed', '2026-12-12', P1, '', 'Low', 'Zone C · Yard', 'Scrap timber cleared and segregated.', { category: 'Housekeeping' }],
  ['Observations', 'observation', 'Damaged barricade near walkway', 'OBS-2026-049', 'Civil Zone 2', 'Closed', '2026-12-09', P1, '', 'Medium', 'Zone B · Walkway', 'Barricade replaced with steel barrier.', { category: 'Barricades' }],
  ['Observations', 'observation', 'Water ingress at ramp lighting', 'OBS-2026-063', 'MEP Team 4', 'Closed', '2026-12-14', P2, '', 'Medium', 'Ramp A', 'IP-rated covers installed and earth leakage tested.', { category: 'Electrical' }],

  // NCR / CAPA
  ['NCR / CAPA', 'ncr', 'NCR-018 — Concrete cube strength below spec', 'NCR-2026-018', 'QA/QC', 'Open', '2026-12-21', P1, '', 'High', 'Zone B · Pier 4', '7-day strength 14% below characteristic value; NDT and core testing raised.', { capaOwner: 'Anand R.' }],
  ['NCR / CAPA', 'ncr', 'NCR-014 — Weld repair records missing', 'NCR-2026-014', 'QA/QC', 'In progress', '2026-12-19', P1, '', 'Medium', 'Zone A · Deck 2', 'Traceability gap for three weld repairs; retrospective UT planned.', { capaOwner: 'Steel Structures' }],
  ['NCR / CAPA', 'ncr', 'NCR-011 — Segmental ring joint tolerance', 'NCR-2026-011', 'Tunnelling JV', 'Closed', '2026-12-05', P2, '', 'High', 'Tunnel Drive 1', 'Joint tolerance corrected and verified by survey.', { capaOwner: 'Kavya M.' }],

  // Incidents
  ['Incidents', 'incident', 'Near miss — dropped hand tool at Deck 3', 'INC-2026-031', 'David Raj', 'Under review', '2026-12-19', P1, '', 'High', 'Zone A · Deck 3', 'Spanner fell inside exclusion zone; no injury. Tool lanyard compliance review.', { category: 'Near miss', injured: 0 }],
  ['Incidents', 'incident', 'First aid — minor hand laceration', 'INC-2026-027', 'Safety Stewards', 'Closed', '2026-12-08', P1, '', 'Low', 'Zone C · Workshop', 'First aid administered; worker returned to work.', { category: 'First aid', injured: 1 }],
  ['Incidents', 'incident', 'Property damage — excavator hit barrier', 'INC-2026-022', 'Plant Team', 'Closed', '2026-11-28', P1, '', 'Medium', 'Zone B · Haul road', 'Barrier replaced; operator re-briefed.', { category: 'Property damage', injured: 0 }],
  ['Incidents', 'incident', 'Near miss — water ingress alarm', 'INC-2026-034', 'Kavya M.', 'Closed', '2026-12-10', P2, '', 'Medium', 'Shaft 3', 'Pump fault alarm investigated; backup pump serviced.', { category: 'Near miss', injured: 0 }],

  // Audits
  ['Audits', 'audit', 'ISO 45001 internal audit — Q4', 'AUD-2026-009', 'Corporate HSEQ', 'In progress', '2026-12-22', P1, '', 'High', 'Metro Rail Depot', 'Quarterly management system audit across 7 clauses.', { score: null }],
  ['Audits', 'audit', 'Tunnel safety assurance audit', 'AUD-2026-011', 'Corporate HSEQ', 'Scheduled', '2026-12-27', P2, '', 'High', 'North Tunnel Section', 'Assurance audit of compressed air and emergency preparedness.', { score: null }],
  ['Audits', 'audit', 'Lifting operations audit', 'AUD-2026-006', 'Lift Division', 'Closed', '2026-11-30', P1, '', 'Medium', 'Metro Rail Depot', 'Closed with 2 minor findings, both verified.', { score: 92 }],

  // PPE
  ['PPE', 'ppe', 'PPE stock — fall arrest harnesses', 'PPE-2026-054', 'Safety Stores', 'Low stock', '2026-12-20', P1, '', 'High', 'Store 1', '8 harnesses in stock against minimum level of 20.', { quantity: 8, minStock: 20 }],
  ['PPE', 'ppe', 'PPE issue — Welding crew batch 12', 'PPE-2026-051', 'Safety Stores', 'Issued', '2026-12-16', P1, '', 'Medium', 'Store 1', 'Welding shields, gauntlets and FR coveralls issued.', { quantity: 24, minStock: 0 }],
  ['PPE', 'ppe', 'PPE stock — Safety helmets', 'PPE-2026-047', 'Safety Stores', 'In stock', '2026-12-31', P1, '', 'Low', 'Store 1', '146 helmets incl. 22 replacement stock.', { quantity: 146, minStock: 50 }],

  // Lifting, scaffolding, emergency, environment
  ['Lifting', 'lifting', 'Lift plan — Precast beam B-204', 'LFT-2026-033', 'Lift Division', 'Approved', '2026-12-18', P1, '', 'High', 'Zone B · Laydown', '180 t crawler crane tandem lift, 34 m radius.', { load: '28.4 t', crane: 'CC-2800' }],
  ['Lifting', 'lifting', 'Lift plan — Generator skid to Plant room', 'LFT-2026-030', 'Lift Division', 'In review', '2026-12-21', P1, '', 'Medium', 'Zone C · Plant room', 'Rigging study and floor loading check.', { load: '11.2 t', crane: 'MC-11' }],
  ['Scaffolding', 'scaffolding', 'Scaffold SC-14 — Deck 4 edge', 'SCF-2026-042', 'Scaffold Team', 'Tagged green', '2026-12-19', P1, '', 'High', 'Zone A · Deck 4', 'Layher frame scaffold with double guardrail; load class 3.', { tag: 'Green', inspector: 'David Raj' }],
  ['Scaffolding', 'scaffolding', 'Scaffold SC-09 — Shaft 3 collar', 'SCF-2026-040', 'Tunnelling JV', 'Inspection due', '2026-12-18', P1, '', 'High', 'Zone C · Shaft 3', 'Weekly inspection due before shaft access.', { tag: 'Amber', inspector: 'Kavya M.' }],
  ['Emergency Management', 'emergency', 'Full site evacuation drill — Q4', 'EMR-2026-012', 'Safety Manager', 'Scheduled', '2026-12-23', P1, '', 'High', 'All zones', 'Evacuation drill with assembly point roll call.', { assembly: 'AP-1 North car park', participants: 210 }],
  ['Emergency Management', 'emergency', 'Emergency lighting test', 'EMR-2026-010', 'MEP Team 4', 'Completed', '2026-12-10', P1, '', 'Medium', 'Zone C · Shaft 3', '90-minute battery discharge test passed.', {}],
  ['Emergency Management', 'emergency', 'Assembly point signage refresh', 'EMR-2026-013', 'Safety Stewards', 'Open', '2026-12-20', P1, '', 'Medium', 'Zone A', 'Photoluminescent signage to be replaced at AP-2.', {}],
  ['Environment', 'environment', 'Dust suppression monitoring — Week 50', 'ENV-2026-048', 'Environmental Cell', 'Compliant', '2026-12-20', P1, '', 'Low', 'Perimeter', 'PM10 24h average 82 µg/m³ against 100 limit.', { reading: 'PM10 82 µg/m³' }],
  ['Environment', 'environment', 'Dewatering discharge quality check', 'ENV-2026-046', 'Environmental Cell', 'Action required', '2026-12-18', P1, '', 'High', 'Shaft 3 outfall', 'Turbidity above consent limit after heavy rain.', { reading: 'Turbidity 68 NTU' }],
  ['Environment', 'environment', 'Waste segregation audit', 'ENV-2026-043', 'Logistics', 'Completed', '2026-12-09', P1, '', 'Low', 'Zone C · Waste yard', '98% segregation compliance; bins relabelled.', {}],

  // Security & access extras (keeps seeded workers untouched)
  ['Visitor Management', 'visitor', 'Visitor pass — A. Sharma (Client)', 'VIS-0214', 'Reception', 'Approved', '2026-12-17', P1, '', 'Medium', 'North Gate', 'CMRL design review meeting; escorted by Anand R.', { host: 'Anand R.', company: 'CMRL', vehicle: 'TN 09 BX 4412' }],
  ['Visitor Management', 'visitor', 'Visitor pass — S. Priya (Auditor)', 'VIS-0211', 'Corporate HSEQ', 'Checked in', '2026-12-17', P1, '', 'Medium', 'North Gate', 'ISO 45001 internal audit.', { host: 'Corporate HSEQ', company: 'BV India' }],
  ['Visitor Management', 'visitor', 'Visitor pass — Delivery technician', 'VIS-0207', 'Reception', 'Checked out', '2026-12-16', P1, '', 'Low', 'East Gate', 'Crane load moment indicator calibration.', { host: 'Lift Division', company: 'Liebherr Service' }],
  ['Visitor Management', 'visitor', 'Visitor pass — M. Farhan (Consultant)', 'VIS-0216', 'Reception', 'Pending', '2026-12-17', P2, '', 'Medium', 'Tunnel Gate', 'Geotechnical instrumentation review.', { host: 'Kavya M.', company: 'AECOM' }],
  ['Vehicle Management', 'vehicle', 'Tipper TN 09 AK 8821', 'VEH-0341', 'Logistics', 'Inside', '2026-12-17', P1, '', 'Medium', 'North Gate', 'Muck removal vehicle; induction valid.', { plate: 'TN 09 AK 8821', driver: 'M. Selvam', vehicleType: 'Tipper' }],
  ['Vehicle Management', 'vehicle', 'Concrete mixer TN 22 CD 1170', 'VEH-0338', 'Logistics', 'Scheduled', '2026-12-17', P1, '', 'Medium', 'East Gate', 'RMC delivery for Pier 4 pour.', { plate: 'TN 22 CD 1170', driver: 'K. Ravi', vehicleType: 'RMC mixer' }],
  ['Vehicle Management', 'vehicle', 'Service van TN 07 BZ 2204', 'VEH-0335', 'Plant Team', 'Exited', '2026-12-16', P1, '', 'Low', 'North Gate', 'Generator service visit.', { plate: 'TN 07 BZ 2204', driver: 'J. Peter', vehicleType: 'Service van' }],
  ['Material Gate Pass', 'material', 'Inbound — TMT rebar 18.6 t', 'MGP-118', 'QA/QC', 'Pending', '2026-12-17', P1, '', 'Medium', 'North Gate', 'Tata Tiscon B500D, heat no. 2291. Awaiting cube test certificate.', { direction: 'Inbound', quantity: '18.6 t' }],
  ['Material Gate Pass', 'material', 'Outbound — Scrap steel 3.2 t', 'MGP-112', 'Logistics', 'Approved', '2026-12-17', P1, '', 'Medium', 'East Gate', 'Authorised scrap return to vendor.', { direction: 'Outbound', quantity: '3.2 t' }],
  ['Material Gate Pass', 'material', 'Inbound — Precast segments 12 nos', 'MGP-109', 'Tunnelling JV', 'Received', '2026-12-16', P2, '', 'Medium', 'Tunnel Gate', 'Ring 212 segments, inspection passed.', { direction: 'Inbound', quantity: '12 nos' }],
  ['Access Control', 'access', 'Tunnel Gate — shift entry pass', 'GA-014', 'Senthil V.', 'Pending', '2026-12-17', P2, '', 'Medium', 'Tunnel Gate', 'Shift A access for ring build crew.', { workerCode: 'WRK-TUN-001', gate: 'Tunnel Gate' }],
  ['Access Control', 'access', 'East Gate — visitor escort access', 'GA-012', 'Senthil V.', 'Verified', '2026-12-17', P1, '', 'Medium', 'East Gate', 'Escorted access verified by gate supervisor.', { workerCode: 'WRK-08421', gate: 'East Gate' }],

  // Workforce (no extra project-001 workers)
  ['Induction', 'induction', 'Site induction batch W50-A', 'IND-2026-050', 'Workforce Admin', 'Scheduled', '2026-12-18', P1, '', 'Medium', 'Induction Hall', '16 new operatives scheduled for 09:00 induction.', { attendees: 16, trainer: 'Meena Iyer' }],
  ['Induction', 'induction', 'Site induction batch W49-B', 'IND-2026-049', 'Workforce Admin', 'Completed', '2026-12-12', P1, '', 'Low', 'Induction Hall', '14 operatives completed; 2 re-scheduled.', { attendees: 14, trainer: 'Safety Stewards' }],
  ['Training', 'training', 'Working at height refresher', 'TRN-2026-071', 'Training Cell', 'Scheduled', '2026-12-20', P1, '', 'High', 'Training Room 1', 'Refresher for 22 operatives, valid 24 months.', { seats: 22, enrolled: 18 }],
  ['Training', 'training', 'First aid at work — 3 day', 'TRN-2026-068', 'Training Cell', 'Completed', '2026-12-11', P1, '', 'Medium', 'Training Room 1', '12 first aiders certified.', { seats: 12, enrolled: 12 }],
  ['Training', 'training', 'Rigging and slinging competency', 'TRN-2026-074', 'Training Cell', 'Planned', '2026-12-29', P1, '', 'Medium', 'Training Room 2', 'External certifying body; 10 seats.', { seats: 10, enrolled: 4 }],
  ['Attendance', 'attendance', 'Manpower roll-up — 17 Dec', 'ATT-2026-350', 'Workforce Admin', 'Finalised', '2026-12-17', P1, '', 'Low', 'Metro Rail Depot', '135 present, 8 absent, 3 on leave.', { present: 135, absent: 8, leave: 3 }],
  ['Attendance', 'attendance', 'Manpower roll-up — 16 Dec', 'ATT-2026-349', 'Workforce Admin', 'Finalised', '2026-12-16', P1, '', 'Low', 'Metro Rail Depot', '128 present, 10 absent, 5 on leave.', { present: 128, absent: 10, leave: 5 }],
  ['Daily Progress Reports', 'dlr', 'DPR — 17 Dec 2026', 'DLR-2026-217', 'Project Control', 'Submitted', '2026-12-17', P1, '', 'Low', 'Metro Rail Depot', 'Concrete pour Pier 4 completed; 42 m³; rebar 6.2 t fixed.', { manpower: 135, progress: 68, weather: 'Clear, 29°C' }],
  ['Daily Progress Reports', 'dlr', 'DPR — 16 Dec 2026', 'DLR-2026-216', 'Project Control', 'Approved', '2026-12-16', P1, '', 'Low', 'Metro Rail Depot', 'Formwork Deck 4; 18 t rebar delivered; 0 lost time.', { manpower: 128, progress: 67, weather: 'Humid, 31°C' }],
  ['Daily Progress Reports', 'dlr', 'DPR — 17 Dec 2026', 'DLR-2026-041', 'Project Control', 'Draft', '2026-12-17', P2, '', 'Low', 'North Tunnel Section', 'Ring 212 built; 6 rings to go for cross passage.', { manpower: 64, progress: 41, weather: 'Clear' }],

  // Documents & reports
  ['Document Intelligence', 'document', 'Lift plan — Precast beam B-204 (Rev C)', 'DOC-2026-118', 'Lift Division', 'Approved', '2026-12-18', P1, '', 'High', 'ProjectWise', 'Engineering lift plan with rigging arrangement.', { docType: 'Method statement', revision: 'C', pages: 14 }],
  ['Document Intelligence', 'document', 'TBM compressed air procedure', 'DOC-2026-112', 'Tunnelling JV', 'In review', '2026-12-20', P2, '', 'Critical', 'ProjectWise', 'Hyperbaric intervention procedure.', { docType: 'Procedure', revision: 'B', pages: 22 }],
  ['Document Intelligence', 'document', 'Temporary works register', 'DOC-2026-104', 'Anand R.', 'Approved', '2026-12-31', P1, '', 'Medium', 'SharePoint', 'Live temporary works register.', { docType: 'Register', revision: '12', pages: 6 }],
  ['Document Intelligence', 'document', 'Monthly HSE statistics — Nov 2026', 'DOC-2026-099', 'Corporate HSEQ', 'Published', '2026-12-05', P1, '', 'Low', 'SharePoint', 'Monthly HSE performance pack.', { docType: 'Report', revision: 'Final', pages: 18 }],
  ['Reports', 'report', 'Weekly safety report — W50', 'RPT-SAF-050', 'Safety Manager', 'In review', '2026-12-18', P1, '', 'Medium', 'Metro Rail Depot', 'Weekly leading and lagging indicator summary.', { period: '12–18 Dec 2026' }],
  ['Reports', 'report', 'Monthly HSE performance — November', 'RPT-HSE-011', 'Corporate HSEQ', 'Approved', '2026-12-05', P1, '', 'Low', 'Metro Rail Depot', 'Board pack with TRIR, LTIFR and audit closure.', { period: 'November 2026' }],
  ['Reports', 'report', 'Tunnel instrumentation report — W50', 'RPT-TUN-050', 'Kavya M.', 'Published', '2026-12-16', P2, '', 'Medium', 'North Tunnel Section', 'Settlement and convergence monitoring.', { period: '12–18 Dec 2026' }],

  // Communication & admin
  ['WhatsApp Centre', 'message', 'Permit approval nudge — Meera S.', 'MSG-WA-207', 'Command Centre', 'Sent', '2026-12-17', P1, '', 'Medium', 'WhatsApp', 'Confined space permit PTW-2026-196 awaiting approval.', { channel: 'WhatsApp', direction: 'Outbound', contact: '+91 98••• ••210' }],
  ['WhatsApp Centre', 'message', 'Shift reminder — Gate 2 crew', 'MSG-WA-205', 'Command Centre', 'Delivered', '2026-12-17', P1, '', 'Low', 'WhatsApp', 'Toolbox talk at 07:30 at Zone B muster point.', { channel: 'WhatsApp', direction: 'Outbound', contact: 'Gate 2 Crew' }],
  ['Email Centre', 'message', 'Weekly HSE report distribution', 'MSG-EM-142', 'Safety Manager', 'Scheduled', '2026-12-18', P1, '', 'Low', 'Email', 'Weekly report to 14 recipients.', { channel: 'Email', direction: 'Outbound', contact: 'HSE Distribution' }],
  ['Email Centre', 'message', 'Client audit notification', 'MSG-EM-140', 'Corporate HSEQ', 'Sent', '2026-12-16', P2, '', 'Medium', 'Email', 'Notice of tunnel safety assurance audit.', { channel: 'Email', direction: 'Outbound', contact: 'CMRL PMC' }],
  ['Support Tickets', 'ticket', 'Tablet scanner pairing issue — North Gate', 'TKT-2026-088', 'IT Service Desk', 'In progress', '2026-12-17', P1, '', 'High', 'North Gate', 'Bluetooth scanner drops pairing after 10 minutes.', { category: 'Gate hardware', assignee: 'IT Service Desk' }],
  ['Support Tickets', 'ticket', 'New user access — QA/QC inspector', 'TKT-2026-085', 'IT Service Desk', 'Open', '2026-12-18', P1, '', 'Medium', 'Metro Rail Depot', 'Project-scoped access for new QA inspector.', { category: 'Access', assignee: 'IT Service Desk' }],
  ['Support Tickets', 'ticket', 'Report export font alignment', 'TKT-2026-080', 'Product Support', 'Resolved', '2026-12-12', P1, '', 'Low', 'Metro Rail Depot', 'PDF header alignment corrected.', { category: 'Reports', assignee: 'Product Support' }],
  ['Integrations', 'integration', 'ProjectWise document sync', 'INT-001', 'IT Administrator', 'Connected', '2026-12-31', P1, '', 'Medium', 'Cloud', 'Document register metadata sync every 15 minutes.', { provider: 'Bentley ProjectWise', status: 'Connected' }],
  ['Integrations', 'integration', 'WhatsApp Business Cloud API', 'INT-002', 'IT Administrator', 'Connected', '2026-12-31', P1, '', 'Medium', 'Cloud', 'Template messages for approvals and alerts.', { provider: 'Meta', status: 'Connected' }],
  ['Integrations', 'integration', 'Access control — turnstile controller', 'INT-003', 'IT Administrator', 'Needs attention', '2026-12-20', P1, '', 'High', 'North Gate', 'Controller firmware v2.4.1 certificate expiring.', { provider: 'HID', status: 'Error' }],
  ['Integrations', 'integration', 'Tally ERP material reconciliation', 'INT-004', 'IT Administrator', 'Not configured', '2026-12-31', P3, '', 'Low', 'Cloud', 'Planned integration for material gate passes.', { provider: 'Tally', status: 'Planned' }],
  ['Organization Settings', 'setting', 'Organization profile', 'SET-ORG-01', 'Org Admin', 'Active', '2026-12-31', P1, '', 'Low', 'Organization', 'SANTRA Infra Projects Pvt Ltd — 6 projects, 482 users.', { orgName: 'SANTRA Infra Projects' }],
  ['Organization Settings', 'setting', 'Data retention policy', 'SET-SEC-04', 'Org Admin', 'Active', '2026-12-31', P1, '', 'Low', 'Organization', 'Audit events retained 7 years; records 10 years.', { retention: '7 years' }],
  ['Organization Settings', 'setting', 'Regional formats', 'SET-LOC-02', 'Org Admin', 'Active', '2026-12-31', P1, '', 'Low', 'Organization', 'Asia/Kolkata · DD MMM YYYY · IST · English / தமிழ்.', { timezone: 'Asia/Kolkata' }],
  ['System Health', 'system', 'SQLite local node', 'SYS-01', 'Platform', 'Operational', '2026-12-31', P1, '', 'Low', 'Local node', 'Embedded API and database running on the local workstation.', { uptime: '99.98%' }],
  ['System Health', 'system', 'Backup — nightly snapshot', 'SYS-02', 'Platform', 'Operational', '2026-12-18', P1, '', 'Low', 'Local node', 'Last snapshot completed at 02:00 IST.', { lastRun: '2026-12-17T02:00:00+05:30' }],

  // Project 014 / 021 operational records
  ['Site Activities', 'activity', 'Ring 212 segment erection', 'ACT-2026-508', 'Tunnelling JV', 'In progress', '2026-12-17', P2, '', 'High', 'Shaft 3 · Drive 1', 'Ring 212 erection in progress; 4 of 6 segments placed.', { progress: 66 }],
  ['Site Activities', 'activity', 'Shaft 3 guide wall', 'ACT-2026-503', 'Civil Zone 5', 'In progress', '2026-12-20', P2, '', 'Medium', 'Shaft 3', 'Guide wall reinforcement and shutters.', { progress: 40 }],
  ['Daily Progress Reports', 'dlr', 'Mobilisation DPR', 'DLR-2026-004', 'Project Control', 'Draft', '2026-12-17', P3, '', 'Low', 'South Viaduct', 'Site establishment and survey transfer.', { manpower: 18, progress: 14, weather: 'Clear' }],
  ['Site Activities', 'activity', 'Pier P-12 starter bars', 'ACT-2026-601', 'Structures', 'Planned', '2026-12-22', P3, '', 'Medium', 'Pier P-12', 'Starter bar fixing scheduled.', { progress: 0 }],
  ['Inspections', 'inspection', 'TBM gantry ventilation check', 'INS-2026-101', 'Tunnelling JV', 'Pending', '2026-12-18', P2, '', 'High', 'Drive 1', 'Ventilation duct integrity and airflow measurement.', { score: null }],
  ['Observations', 'observation', 'Loose trailing cable hanger at Ring 210', 'OBS-2026-071', 'Tunnelling JV', 'Closed', '2026-12-18', P2, '', 'Medium', 'Drive 1', 'Cable hanger re-fixed and cable routed on insulated hooks.', { category: 'Electrical' }],
  ['Contractors', 'contractor', 'Metro Contractors', 'CON-2026-001', 'Rajesh N.', 'Approved', '2027-03-31', P1, 'Civil & structures', 'Low', 'Metro Rail Depot', 'Principal civil contractor for depot and approach viaduct.', { workers: 86, compliance: 94, contact: 'rajesh@metrocontractors.example' }],
  ['Contractors', 'contractor', 'North Infra Ltd.', 'CON-2026-004', 'Priya S.', 'Approved', '2027-03-31', P1, 'MEP & utilities', 'Low', 'Metro Rail Depot', 'MEP, utilities and electrical packages.', { workers: 44, compliance: 89, contact: 'priya@northinfra.example' }],
  ['Contractors', 'contractor', 'Tunnelling JV', 'CON-2026-007', 'Ramesh B.', 'Review due', '2026-12-24', P2, 'Tunnelling', 'Medium', 'North Tunnel Section', 'Twin-bore tunnel and shaft works joint venture.', { workers: 64, compliance: 82, contact: 'ramesh@tunnellingjv.example' }],
  ['Contractors', 'contractor', 'East Safety Co.', 'CON-2026-009', 'Joseph D.', 'Approved', '2027-03-31', P1, 'Safety services', 'Low', 'Metro Rail Depot', 'Fire watch, safety stewards and confined space standby.', { workers: 18, compliance: 96, contact: 'joseph@eastsafety.example' }],
  ['Incidents', 'incident', 'Near miss — segment lift swing', 'INC-2026-036', 'Kavya M.', 'Open', '2026-12-18', P2, '', 'High', 'Shaft 3', 'Load swung close to exclusion barrier; tagline not attached.', { category: 'Near miss', injured: 0 }],
  ['NCR / CAPA', 'ncr', 'NCR-021 — Guide wall cover below spec', 'NCR-2026-021', 'QA/QC', 'Open', '2026-12-22', P2, '', 'Medium', 'Shaft 3', 'Concrete cover measured 38 mm against 50 mm spec.', { capaOwner: 'Kavya M.' }],
  ['Equipment', 'equipment', 'Tunnel Boring Machine TBM-2', 'EQ-TBM-002', 'Tunnelling JV', 'Operating', '2026-12-31', P2, '', 'High', 'Drive 1', 'Shield 6.4 m, 1,240 rings completed.', {}],
  ['Equipment', 'equipment', 'Gantry crane GC-02', 'EQ-GC-002', 'Tunnelling JV', 'Certified', '2027-01-15', P2, '', 'Medium', 'Shaft 3', '20 t segment handling gantry.', {}],
  ['Permit to Work', 'permit', 'Survey over live track — Night', 'PTW-2026-150', 'Kavya M.', 'Closed', '2026-12-04', P2, '', 'High', 'Tunnel Drive 1', 'Night possession survey completed.', { risk: 'High' }],
]

export const sampleNotifications = [
  ['PR-2026-001', 'alert', 'Permit expiring today', 'PTW-2026-184 Crane lifting permit expires at 17:00. Confirm close-out or extension.', 'critical', 'Permit to Work'],
  ['PR-2026-001', 'approval', 'Confined space permit awaiting approval', 'PTW-2026-196 requires a second authorised approver.', 'warning', 'Permit to Work'],
  ['PR-2026-001', 'alert', 'PPE stock below minimum', 'Fall arrest harnesses: 8 in stock against minimum 20.', 'warning', 'PPE'],
  ['PR-2026-001', 'info', 'Visitor awaiting approval', 'VIS-0216 M. Farhan is waiting at Tunnel Gate.', 'info', 'Visitor Management'],
  ['PR-2026-001', 'alert', 'Equipment inspection due', 'EQ-MC-011 Mobile Crane MC-11 inspection due 18 Dec.', 'warning', 'Equipment'],
  ['PR-2026-001', 'success', 'NCR-011 closed', 'Segmental ring joint tolerance NCR verified and closed.', 'success', 'NCR / CAPA'],
  ['PR-2026-014', 'alert', 'Turbidity above consent limit', 'Shaft 3 outfall reading 68 NTU after rainfall.', 'critical', 'Environment'],
  ['PR-2026-014', 'warning', 'TBM gantry ventilation inspection pending', 'INS-2026-101 at Drive 1 is awaiting completion, scheduled 18 Dec.', 'warning', 'Inspections'],
]

export const sampleSafetyTrend = [
  ['Jan', 78, 3], ['Feb', 82, 2], ['Mar', 80, 3], ['Apr', 86, 2],
  ['May', 84, 1], ['Jun', 91, 1], ['Jul', 88, 2], ['Aug', 94, 1],
  ['Sep', 92, 1], ['Oct', 96, 0],
]

export const sampleAttendance = [
  ['Mon', 118], ['Tue', 126], ['Wed', 121], ['Thu', 135],
  ['Fri', 128], ['Sat', 92], ['Sun', 68],
]

// Alternative trends for secondary projects, derived from base with deterministic variation.
export function trendForProject(projectId) {
  if (projectId === 'PR-2026-001') return { safety: sampleSafetyTrend, attendance: sampleAttendance }
  const shift = projectId === 'PR-2026-014' ? -4 : -11
  const incidents = projectId === 'PR-2026-014' ? [1, 1, 0, 1, 0, 1, 0, 0, 1, 0] : [0, 0, 1, 0, 0, 0, 1, 0, 0, 0]
  const safety = sampleSafetyTrend.map(([month, score, lost], index) => [month, Math.max(52, Math.min(97, score + shift + [0, 1, -1, 2, 0, 1, -2, 1, 0, 2][index])), incidents[index] ?? (lost > 0 ? 1 : 0)])
  const base = projectId === 'PR-2026-014' ? 0.48 : 0.2
  const attendance = sampleAttendance.map(([day, count], index) => [day, Math.max(0, Math.round(count * base + (index % 3) * 2))])
  return { safety, attendance }
}

export const sampleZones = [
  { id: 'zone-a', name: 'Zone A · Depot & Operations', x: 4, y: 6, w: 42, h: 38, type: 'building', color: '#8DB9F0', description: 'Operations control centre, stabling yard and administration.' },
  { id: 'zone-b', name: 'Zone B · Viaduct & Pier Works', x: 50, y: 6, w: 46, h: 38, type: 'structure', color: '#438BD8', description: 'Pier construction, precast laydown and heavy lifting.' },
  { id: 'zone-c', name: 'Zone C · Shaft & Tunnel Works', x: 4, y: 50, w: 42, h: 42, type: 'excavation', color: '#D94B4B', description: 'Shaft 3, TBM launch and confined space works.' },
  { id: 'zone-d', name: 'Zone D · Logistics & Stores', x: 50, y: 50, w: 24, h: 42, type: 'logistics', color: '#20A779', description: 'Stores, laydown, fabrication and waste segregation.' },
  { id: 'zone-e', name: 'Zone E · Assembly & Welfare', x: 78, y: 50, w: 18, h: 42, type: 'welfare', color: '#A78BFA', description: 'Assembly point AP-1, induction hall, canteen and first aid.' },
]

export const sampleGateLocations = [
  { id: 'north', name: 'North Gate', type: 'Main workforce & visitors', x: 42, y: 4, status: 'Open' },
  { id: 'east', name: 'East Gate', type: 'Heavy vehicles & materials', x: 96, y: 32, status: 'Open' },
  { id: 'tunnel', name: 'Tunnel Gate', type: 'Tunnel & shaft access', x: 6, y: 94, status: 'Open' },
  { id: 'west', name: 'West Emergency Gate', type: 'Emergency egress only', x: 2, y: 30, status: 'Controlled' },
]

export const sampleEmergencyPoints = [
  { id: 'ap-1', name: 'AP-1 · North Car Park', type: 'assembly', x: 86, y: 44 },
  { id: 'ap-2', name: 'AP-2 · East Laydown', type: 'assembly', x: 88, y: 96 },
  { id: 'ex-1', name: 'Emergency Exit West', type: 'exit', x: 2, y: 28 },
  { id: 'ex-2', name: 'Emergency Exit North', type: 'exit', x: 30, y: 4 },
]

export const sampleFireEquipment = [
  { id: 'fe-1', name: 'Fire Point F-01', type: 'fire', x: 14, y: 22 },
  { id: 'fe-2', name: 'Fire Point F-02', type: 'fire', x: 64, y: 20 },
  { id: 'fe-3', name: 'Fire Point F-03', type: 'fire', x: 18, y: 68 },
  { id: 'fe-4', name: 'Fire Tender Bay', type: 'fire', x: 76, y: 86 },
]

export const sampleGatePasses = [
  ['GA-001', 'North Gate entry', 'Senthil V.', 'Verified', '2026-12-16', 'PR-2026-001'],
]

export const sampleGateEvents = [
  ['PR-2026-001', 'WRK-08421', 'IN', 'North Gate', 'QR scan', 'Granted', 'Induction valid · Access verified'],
  ['PR-2026-001', 'WRK-09118', 'IN', 'North Gate', 'QR scan', 'Granted', 'Induction valid · Access verified'],
  ['PR-2026-001', 'WRK-07764', 'OUT', 'North Gate', 'QR scan', 'Granted', 'Shift end exit'],
  ['PR-2026-001', 'GA-001', 'IN', 'North Gate', 'QR scan', 'Granted', 'Access pass verified'],
  ['PR-2026-001', 'VIS-0209', 'IN', 'North Gate', 'Manual', 'Denied', 'Host approval pending'],
  ['PR-2026-001', 'UNKNOWN-8841', 'IN', 'East Gate', 'QR scan', 'Denied', 'Invalid ID — not registered'],
  ['PR-2026-001', 'VEH-0341', 'IN', 'North Gate', 'ANPR', 'Granted', 'Tipper TN 09 AK 8821'],
]
