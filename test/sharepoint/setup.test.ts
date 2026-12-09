import type { Either } from '@b-jones-rfd/func-help'
import { describe, expect, it } from 'vitest'
import type {
  PostOptions,
  SpClient,
  SpError,
} from '../../src/sharepoint/client.js'
import { LISTS } from '../../src/sharepoint/schema.js'
import {
  checkSetup,
  createMissing,
  describeStep,
  needsCreate,
  recycleLists,
  type FieldStatus,
  type SetupReport,
} from '../../src/sharepoint/setup.js'
import { fakeSite, type FakeSite } from './fake-site.js'

const right = <L, A>(result: Either<L, A>): A =>
  result.fold(
    (l) => {
      throw new Error(`expected Right, got ${JSON.stringify(l)}`)
    },
    (a) => a
  )

const leftOf = <L, A>(result: Either<L, A>): L =>
  result.fold(
    (l) => l,
    () => {
      throw new Error('expected Left')
    }
  )

const check = async (site: FakeSite): Promise<SetupReport> =>
  right(await checkSetup(site.client).run())

/** A site with every cairn list and field, set up by `createMissing`. */
const complete = async (): Promise<FakeSite> => {
  const site = fakeSite()
  right(await createMissing(site.client, await check(site)).run())
  site.writes.length = 0
  return site
}

const list = (site: FakeSite, title: string) => {
  const found = site.lists.find((l) => l.Title === title)
  if (found === undefined) throw new Error(`no list ${title}`)
  return found
}

const fieldOf = (site: FakeSite, title: string, name: string) => {
  const found = list(site, title).fields.find((f) => f.InternalName === name)
  if (found === undefined) throw new Error(`no field ${name}`)
  return found
}

/** Each field's status on list `key`, by internal name. */
const statuses = (
  report: SetupReport,
  key: string
): Record<string, FieldStatus> => {
  const l = report.lists.find((x) => x.key === key)
  if (l === undefined || l.state !== 'present')
    throw new Error(`${key} missing`)
  return Object.fromEntries(l.fields.map((f) => [f.def.internalName, f.status]))
}

const forbidden: SpError = {
  kind: 'http',
  status: 403,
  code: null,
  message: 'Access denied.',
}

describe('checkSetup', () => {
  it('reports three missing lists and a missing library on an empty site', async () => {
    const report = await check(fakeSite())
    expect(report.web.title).toBe('Dev Site')
    expect(report.canManageLists).toBe(true)
    expect(report.lists.map((l) => [l.title, l.state])).toEqual([
      ['CairnBoards', 'missing'],
      ['CairnLists', 'missing'],
      ['CairnCards', 'missing'],
      ['CairnBackgrounds', 'missing'],
    ])
    expect(report.complete).toBe(false)
    expect(needsCreate(report)).toBe(true)
  })

  it('reads ManageLists from the permission bits', async () => {
    const site = fakeSite()
    site.canManageLists = false
    expect((await check(site)).canManageLists).toBe(false)
  })

  it('reports a fully set-up site as complete', async () => {
    const report = await check(await complete())
    expect(report.complete).toBe(true)
    expect(needsCreate(report)).toBe(false)
    expect(Object.values(statuses(report, 'cards'))).toEqual(
      Array(7).fill('ok')
    )
  })

  it('reports missing, renamed, wrong-type and unindexed fields', async () => {
    const site = await complete()
    const cards = list(site, 'CairnCards')
    cards.fields = cards.fields.filter(
      (f) => f.InternalName !== 'CairnDescription'
    )
    fieldOf(site, 'CairnCards', 'CairnDue').InternalName = 'CairnDue0'
    fieldOf(site, 'CairnCards', 'CairnList').Indexed = false
    fieldOf(site, 'CairnCards', 'CairnPosition').TypeAsString = 'Note'
    fieldOf(site, 'CairnCards', 'CairnAssignees').AllowMultipleValues = false

    const report = await check(site)
    expect(statuses(report, 'cards')).toEqual({
      CairnBoard: 'ok',
      CairnList: 'not-indexed',
      CairnPosition: 'wrong-type',
      CairnDescription: 'missing',
      CairnAssignees: 'wrong-type',
      CairnDue: 'missing',
      CairnArchived: 'ok',
    })
    const l = report.lists[2]
    if (l?.state !== 'present') throw new Error('cards missing')
    expect(
      l.fields.find((f) => f.def.internalName === 'CairnDue')?.actual
    ).toBe('CairnDue0')
    expect(
      l.fields.find((f) => f.def.internalName === 'CairnPosition')?.actual
    ).toBe('Note')
    expect(report.complete).toBe(false)
  })

  it('reports a lookup to the wrong list as wrong-type', async () => {
    const site = await complete()
    fieldOf(site, 'CairnCards', 'CairnList').LookupList = list(
      site,
      'CairnBoards'
    ).Id
    expect(statuses(await check(site), 'cards').CairnList).toBe('wrong-type')
  })

  it('reports item counts', async () => {
    const site = await complete()
    list(site, 'CairnBoards').ItemCount = 3
    const boards = (await check(site)).lists[0]
    expect(boards?.state === 'present' && boards.itemCount).toBe(3)
  })

  it('reports a missing library on an otherwise complete site', async () => {
    const site = await complete()
    site.lists.splice(3, 1)
    const report = await check(site)
    expect(report.lists.map((l) => [l.key, l.state])).toEqual([
      ['boards', 'present'],
      ['lists', 'present'],
      ['cards', 'present'],
      ['backgrounds', 'missing'],
    ])
    expect(report.complete).toBe(false)
    expect(needsCreate(report)).toBe(true)
  })

  it('reports the library’s file count as its item count', async () => {
    const site = await complete()
    list(site, 'CairnBackgrounds').ItemCount = 5
    const library = (await check(site)).lists[3]
    expect(library?.state === 'present' && library.itemCount).toBe(5)
  })

  it('is a Left when a read fails', async () => {
    const site = fakeSite()
    site.failOn = { fragment: 'effectivebasepermissions', error: forbidden }
    expect(leftOf(await checkSetup(site.client).run())).toEqual(forbidden)
  })
})

describe('createMissing', () => {
  it('creates the lists and fields in order on an empty site', async () => {
    const site = fakeSite()
    const steps = right(
      await createMissing(site.client, await check(site)).run()
    )

    expect(steps.filter((s) => s.kind === 'list-created')).toEqual([
      { kind: 'list-created', list: 'CairnBoards' },
      { kind: 'list-created', list: 'CairnLists' },
      { kind: 'list-created', list: 'CairnCards' },
      { kind: 'list-created', list: 'CairnBackgrounds' },
    ])
    expect(steps).toHaveLength(4 + 4 + 3 + 7 + 2)
    expect(
      site.writes.map((w) => w.path.replace(/guid'[^']+'/, 'guid'))
    ).toEqual([
      '_api/web/lists',
      ...Array(4).fill('_api/web/lists(guid)/fields/createfieldasxml'),
      '_api/web/lists',
      ...Array(3).fill('_api/web/lists(guid)/fields/createfieldasxml'),
      '_api/web/lists',
      ...Array(7).fill('_api/web/lists(guid)/fields/createfieldasxml'),
      '_api/web/lists',
      ...Array(2).fill('_api/web/lists(guid)/fields/createfieldasxml'),
    ])
    expect((await check(site)).complete).toBe(true)
  })

  it('creates fields with verbose XML bodies naming the real Boards GUID', async () => {
    const site = fakeSite()
    right(await createMissing(site.client, await check(site)).run())
    const boardsId = list(site, 'CairnBoards').Id
    const listsId = list(site, 'CairnLists').Id
    const lookup = site.writes.find(
      (w) =>
        w.path === `_api/web/lists(guid'${listsId}')/fields/createfieldasxml` &&
        (
          w.body as { parameters: { SchemaXml: string } }
        ).parameters.SchemaXml.includes('Name="CairnBoard"')
    )
    expect(lookup?.verbose).toBe(true)
    expect(lookup?.body).toEqual({
      parameters: {
        __metadata: { type: 'SP.XmlSchemaFieldCreationInformation' },
        SchemaXml: `<Field Type="Lookup" Name="CairnBoard" StaticName="CairnBoard" DisplayName="Board" List="{${boardsId}}" ShowField="Title" Indexed="TRUE" />`,
        Options: 8,
      },
    })
    const newList = site.writes[0]
    expect(newList?.verbose).toBe(false)
    expect(newList?.body).toEqual({
      Title: 'CairnBoards',
      Description: 'cairn boards.',
      BaseTemplate: 100,
    })
  })

  it('makes no writes on a complete site', async () => {
    const site = await complete()
    const steps = right(
      await createMissing(site.client, await check(site)).run()
    )
    expect(steps).toEqual([])
    expect(site.writes).toEqual([])
  })

  it('creates only what is missing, indexes, and leaves wrong types alone', async () => {
    const site = await complete()
    const cards = list(site, 'CairnCards')
    cards.fields = cards.fields.filter((f) => f.InternalName !== 'CairnDue')
    fieldOf(site, 'CairnCards', 'CairnList').Indexed = false
    fieldOf(site, 'CairnCards', 'CairnPosition').TypeAsString = 'Note'

    const steps = right(
      await createMissing(site.client, await check(site)).run()
    )
    expect(steps).toEqual([
      { kind: 'field-created', list: 'CairnCards', field: 'CairnDue' },
      { kind: 'field-indexed', list: 'CairnCards', field: 'CairnList' },
    ])
    const merge = site.writes[1]
    expect(merge?.path).toBe(
      `_api/web/lists(guid'${cards.Id}')/fields/getbyinternalnameortitle('CairnList')`
    )
    expect(merge?.method).toBe('MERGE')
    expect(merge?.body).toEqual({ Indexed: true })

    const after = statuses(await check(site), 'cards')
    expect(after.CairnDue).toBe('ok')
    expect(after.CairnList).toBe('ok')
    expect(after.CairnPosition).toBe('wrong-type')
  })

  it('creates the library as a Picture Library with its fields, and adds Background to existing boards', async () => {
    const site = await complete()
    site.lists.splice(3, 1)
    const boards = list(site, 'CairnBoards')
    boards.fields = boards.fields.filter(
      (f) => f.InternalName !== 'CairnBackground'
    )

    const steps = right(
      await createMissing(site.client, await check(site)).run()
    )
    expect(steps).toEqual([
      { kind: 'field-created', list: 'CairnBoards', field: 'CairnBackground' },
      { kind: 'list-created', list: 'CairnBackgrounds' },
      {
        kind: 'field-created',
        list: 'CairnBackgrounds',
        field: 'CairnCredit',
      },
      {
        kind: 'field-created',
        list: 'CairnBackgrounds',
        field: 'CairnArchived',
      },
    ])
    const created = site.writes.find((w) => w.path === '_api/web/lists')
    expect(created?.body).toEqual({
      Title: 'CairnBackgrounds',
      Description: LISTS.backgrounds.description,
      BaseTemplate: 109,
    })
    expect(list(site, 'CairnBackgrounds').BaseTemplate).toBe(109)
    expect(fieldOf(site, 'CairnBoards', 'CairnBackground')).toMatchObject({
      TypeAsString: 'Text',
    })
    expect(fieldOf(site, 'CairnBackgrounds', 'CairnArchived')).toMatchObject({
      TypeAsString: 'Boolean',
    })
    expect((await check(site)).complete).toBe(true)
  })

  it('creates a missing later list against the existing Boards list', async () => {
    const site = await complete()
    const boardsId = list(site, 'CairnBoards').Id
    site.lists.splice(1, 2)
    right(await createMissing(site.client, await check(site)).run())
    expect(fieldOf(site, 'CairnLists', 'CairnBoard').LookupList).toBe(
      `{${boardsId}}`.toUpperCase()
    )
    expect((await check(site)).complete).toBe(true)
  })

  it('stops at the first failure with the steps so far', async () => {
    const site = fakeSite()
    const report = await check(site)
    let creates = 0
    const post = site.client.post
    const client: SpClient = {
      ...site.client,
      post: (path: string, body?: unknown, options?: PostOptions) => {
        if (path.endsWith('createfieldasxml') && ++creates === 2)
          site.failOn = { fragment: 'createfieldasxml', error: forbidden }
        return post(path, body, options)
      },
    }
    const failure = leftOf(await createMissing(client, report).run())
    expect(failure.error).toEqual(forbidden)
    expect(failure.steps).toEqual([
      { kind: 'list-created', list: 'CairnBoards' },
      { kind: 'field-created', list: 'CairnBoards', field: 'CairnDescription' },
    ])
    expect(site.lists.map((l) => l.Title)).toEqual(['CairnBoards'])
  })

  it('starts a fresh log on each run', async () => {
    const site = fakeSite()
    const run = createMissing(site.client, await check(site))
    expect(right(await run.run())).toHaveLength(20)
    site.lists.length = 0
    expect(right(await run.run())).toHaveLength(20)
  })
})

describe('recycleLists', () => {
  it('recycles the lists in reverse creation order, then the library', async () => {
    const site = await complete()
    const steps = right(
      await recycleLists(site.client, await check(site)).run()
    )
    expect(steps).toEqual([
      { kind: 'list-recycled', list: 'CairnCards' },
      { kind: 'list-recycled', list: 'CairnLists' },
      { kind: 'list-recycled', list: 'CairnBoards' },
      { kind: 'list-recycled', list: 'CairnBackgrounds' },
    ])
    expect(site.writes.map((w) => w.path)).toEqual([
      "_api/web/lists/getbytitle('CairnCards')/recycle()",
      "_api/web/lists/getbytitle('CairnLists')/recycle()",
      "_api/web/lists/getbytitle('CairnBoards')/recycle()",
      "_api/web/lists/getbytitle('CairnBackgrounds')/recycle()",
    ])
    expect(site.lists).toEqual([])
  })

  it('skips lists that are missing', async () => {
    const site = await complete()
    site.lists.splice(2, 1)
    const steps = right(
      await recycleLists(site.client, await check(site)).run()
    )
    expect(steps.map((s) => s.list)).toEqual([
      'CairnLists',
      'CairnBoards',
      'CairnBackgrounds',
    ])
  })

  it('stops at the first failure with the steps so far', async () => {
    const site = await complete()
    const report = await check(site)
    site.failOn = { fragment: "getbytitle('CairnLists')", error: forbidden }
    const failure = leftOf(await recycleLists(site.client, report).run())
    expect(failure).toEqual({
      error: forbidden,
      steps: [{ kind: 'list-recycled', list: 'CairnCards' }],
    })
    expect(site.lists.map((l) => l.Title)).toEqual([
      'CairnBoards',
      'CairnLists',
      'CairnBackgrounds',
    ])
  })
})

describe('describeStep', () => {
  it('calls the library a library and the rest lists', () => {
    expect(
      describeStep({ kind: 'list-created', list: 'CairnBackgrounds' })
    ).toBe('Created library CairnBackgrounds')
    expect(describeStep({ kind: 'list-recycled', list: 'CairnCards' })).toBe(
      'Sent list CairnCards to the recycle bin'
    )
  })
})
