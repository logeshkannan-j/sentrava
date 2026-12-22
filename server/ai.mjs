// Biggie's built-in engine: the public entry point used by the web chat, the WhatsApp rule-based replies and the
// tests. It reasons over the real project records the caller may see, the monthly safety report, the safety
// knowledge base (shared/safety-knowledge.json) and the workflow catalog — no external model or network call.
//
//   generateAiReply()     → server/biggie-planner.mjs (what a question asks, and the answer to it)
//   detectRegisterFocus() → server/biggie-records.mjs (which register a message names)
export { generateAiReply } from './biggie-planner.mjs'
export { detectRegisterFocus } from './biggie-records.mjs'
