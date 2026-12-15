// Names in the order a person expects: "Server 2" before "Server 10", and
// capitals and accents not set apart.

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export const byName = (a: { name: string }, b: { name: string }): number => collator.compare(a.name, b.name)
