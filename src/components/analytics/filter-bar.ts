/**
 * Classes for a SegmentedControl that chooses which charts show. On a phone the choices stand two to a row as
 * full-height (40px) buttons, and with an odd number the first one ("All") takes a row to itself; from the `sm`
 * width up it is the usual single row.
 */
export function filterBarClass(count: number) {
  return [
    'grid w-full grid-cols-2 [&>button]:h-10 [&>button]:justify-center',
    count % 2 === 1 ? 'max-sm:[&>button:first-child]:col-span-2' : '',
    'sm:inline-flex sm:w-auto sm:[&>button]:h-[2.125rem]',
  ].filter(Boolean).join(' ')
}
