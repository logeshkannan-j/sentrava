import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { siteDay } from './site-time.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const catalog = JSON.parse(readFileSync(resolve(root, 'shared/registers.json'), 'utf8'))

/** Every supported register, keyed by record type. Single source of truth for the API and the UI. */
export const registers = catalog.registers
export const registerTypes = Object.keys(registers)
export const registerModules = [...new Set(Object.values(registers).map((register) => register.module))]

export function registerFor(type) {
  return registers[type] ?? null
}

const isBlank = (value) => value === undefined || value === null || value === ''

function isValidDate(value) {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`))
    && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value
}

/**
 * Validates a register's structured details (the `meta` object) against its own field definition.
 * Unknown legacy keys are preserved rather than rejected, so existing records keep their data.
 */
export function validateRegisterMeta(type, meta, { partial = false } = {}) {
  const issues = []
  const register = registerFor(type)
  if (!register || isBlank(meta)) {
    if (!register || partial) return issues
    const required = (register?.fields ?? []).filter((field) => field.required)
    for (const field of required) issues.push(`${field.label} is required.`)
    return issues
  }
  if (typeof meta !== 'object' || Array.isArray(meta)) return ['meta must be an object.']
  const fields = new Map(register.fields.map((field) => [field.key, field]))
  for (const field of register.fields) {
    const value = meta[field.key]
    if (isBlank(value)) {
      if (field.required && !partial) issues.push(`${field.label} is required.`)
      continue
    }
    if (field.type === 'number') {
      if (!Number.isFinite(Number(value))) issues.push(`${field.label} must be a number.`)
      continue
    }
    if (field.type === 'date') {
      if (!isValidDate(String(value))) issues.push(`${field.label} must be a valid date in YYYY-MM-DD format.`)
      continue
    }
    if (typeof value !== 'string') { issues.push(`${field.label} must be text.`); continue }
    if (value.length > 2000) issues.push(`${field.label} must be 2000 characters or fewer.`)
    if (field.type === 'select' && field.options && !field.options.includes(value)) {
      issues.push(`${field.label} must be one of: ${field.options.join(', ')}.`)
    }
  }
  // Keys that are not part of this register's definition are kept for compatibility with imported or legacy data.
  void fields
  return issues
}

/** Next human-readable reference for a register, e.g. PTW-2026-197. */
export function nextReference(rows, type, now = new Date()) {
  const register = registerFor(type)
  if (!register) return ''
  // The site's year: a permit raised just after midnight on 1 January belongs to the new year.
  const year = Number(siteDay(now).slice(0, 4)) || now.getUTCFullYear()
  const pattern = new RegExp(`^${register.prefix}-${year}-(\\d+)$`, 'i')
  let highest = 0
  for (const row of rows) {
    const match = String(row.reference ?? row.code ?? '').match(pattern)
    if (match) highest = Math.max(highest, Number(match[1]))
  }
  return `${register.prefix}-${year}-${String(highest + 1).padStart(3, '0')}`
}
