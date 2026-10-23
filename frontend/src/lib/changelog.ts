import changelogSource from '../../../CHANGELOG.md?raw'

/**
 * Release history parsed from the repository's CHANGELOG.md.
 *
 * The changelog is the single stored copy of release notes: GitHub Releases,
 * developers browsing the repo, and this in-app panel all read the same file.
 * It is imported as raw text at build time, so the panel works offline and
 * cannot drift from the repository.
 *
 * Each bullet is a single line in the source, which keeps this parser small:
 * there are no continuation lines to fold back together.
 */

export type ReleaseSection = {
  /** Section title, e.g. 新增 / 变更 / 修复. */
  title: string
  items: string[]
}

export type Release = {
  version: string
  date: string | null
  sections: ReleaseSection[]
}

const RELEASE_HEADING = /^##\s+\[([^\]]+)\](?:\s*-\s*(\d{4}-\d{2}-\d{2}))?\s*$/
const SECTION_HEADING = /^###\s+(.+?)\s*$/
const LIST_ITEM = /^[-*]\s+(.+)$/

export function parseChangelog(markdown: string): Release[] {
  const releases: Release[] = []
  let current: Release | null = null
  let section: ReleaseSection | null = null

  const closeSection = () => {
    if (current && section && section.items.length) current.sections.push(section)
    section = null
  }

  const closeRelease = () => {
    closeSection()
    if (current && current.sections.length) releases.push(current)
    current = null
  }

  for (const line of markdown.split(/\r?\n/)) {
    const release = RELEASE_HEADING.exec(line)
    if (release) {
      closeRelease()
      // "Unreleased" is a placeholder for work in progress, not a version.
      if (release[1].toLowerCase() === 'unreleased') continue
      current = { version: release[1], date: release[2] ?? null, sections: [] }
      continue
    }
    if (line.startsWith('## ')) {
      closeRelease()
      continue
    }
    if (!current) continue

    const heading = SECTION_HEADING.exec(line)
    if (heading) {
      closeSection()
      section = { title: heading[1].trim(), items: [] }
      continue
    }

    const item = LIST_ITEM.exec(line.trim())
    if (item && section) section.items.push(item[1].trim())
  }

  closeRelease()
  return releases
}

export const RELEASES: Release[] = parseChangelog(changelogSource)

/** Parse `1.2.3` or `v1.2.3` into comparable parts; null when unparsable. */
export function parseVersion(value: string): number[] | null {
  const match = /^v?(\d+(?:\.\d+)*)$/.exec(value.trim())
  if (!match) return null
  return match[1].split('.').map((part) => Number.parseInt(part, 10))
}

/**
 * Compare two version arrays element-wise.
 *
 * Missing trailing parts count as zero, so `1.2` and `1.2.0` compare equal
 * instead of one being treated as incomplete.
 */
export function compareVersions(left: number[], right: number[]): number {
  const width = Math.max(left.length, right.length)
  for (let index = 0; index < width; index += 1) {
    const a = left[index] ?? 0
    const b = right[index] ?? 0
    if (a !== b) return a > b ? 1 : -1
  }
  return 0
}
