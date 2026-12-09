import { describe, expect, it } from 'vitest'
import {
  FIELDS,
  fieldXml,
  isLibrary,
  LISTS,
  restName,
  SCHEMA,
  type FieldDef,
} from '../../src/sharepoint/schema.js'

const xml = (field: FieldDef, ids = {}): string =>
  fieldXml(field, ids).fold(
    (missing) => {
      throw new Error(`missing ${missing}`)
    },
    (x) => x
  )

const BOARDS_ID = '1a2b3c4d-0000-0000-0000-000000000001'

describe('fieldXml', () => {
  it('writes a Text field with its max length', () => {
    expect(
      xml({
        internalName: 'CairnDue',
        displayName: 'Due date',
        kind: 'Text',
        maxLength: 10,
      })
    ).toBe(
      '<Field Type="Text" Name="CairnDue" StaticName="CairnDue" DisplayName="Due date" MaxLength="10" />'
    )
  })

  it('writes a plain-text Note', () => {
    expect(
      xml({
        internalName: 'CairnDescription',
        displayName: 'Description',
        kind: 'Note',
      })
    ).toBe(
      '<Field Type="Note" Name="CairnDescription" StaticName="CairnDescription" DisplayName="Description" NumLines="6" RichText="FALSE" />'
    )
  })

  it('writes a Boolean defaulting to 0', () => {
    expect(
      xml({
        internalName: 'CairnArchived',
        displayName: 'Archived',
        kind: 'Boolean',
      })
    ).toBe(
      '<Field Type="Boolean" Name="CairnArchived" StaticName="CairnArchived" DisplayName="Archived"><Default>0</Default></Field>'
    )
  })

  it('writes an indexed Lookup naming its target list by GUID', () => {
    expect(
      xml(
        {
          internalName: 'CairnBoard',
          displayName: 'Board',
          kind: 'Lookup',
          lookupList: 'boards',
          indexed: true,
        },
        { boards: BOARDS_ID }
      )
    ).toBe(
      `<Field Type="Lookup" Name="CairnBoard" StaticName="CairnBoard" DisplayName="Board" List="{${BOARDS_ID}}" ShowField="Title" Indexed="TRUE" />`
    )
  })

  it('refuses a Lookup whose target list has no id', () => {
    const result = fieldXml(
      {
        internalName: 'CairnList',
        displayName: 'List',
        kind: 'Lookup',
        lookupList: 'lists',
      },
      { boards: BOARDS_ID }
    )
    expect(result.isLeft()).toBe(true)
    expect(
      result.fold<string | null>(
        (l) => l,
        () => null
      )
    ).toBe('lists')
  })

  it('writes people-only User and UserMulti fields', () => {
    expect(
      xml({ internalName: 'CairnOwner', displayName: 'Owner', kind: 'User' })
    ).toBe(
      '<Field Type="User" Name="CairnOwner" StaticName="CairnOwner" DisplayName="Owner" UserSelectionMode="PeopleOnly" />'
    )
    expect(
      xml({
        internalName: 'CairnMembers',
        displayName: 'Members',
        kind: 'UserMulti',
      })
    ).toBe(
      '<Field Type="UserMulti" Name="CairnMembers" StaticName="CairnMembers" DisplayName="Members" UserSelectionMode="PeopleOnly" Mult="TRUE" />'
    )
  })

  it('escapes XML in names', () => {
    expect(
      xml({ internalName: 'CairnX', displayName: 'A & "B" <C>', kind: 'Note' })
    ).toContain('DisplayName="A &amp; &quot;B&quot; &lt;C&gt;"')
  })
})

describe('SCHEMA', () => {
  it('has the three lists, then the library, in creation order', () => {
    expect(SCHEMA.map((l) => [l.key, l.title, l.baseTemplate])).toEqual([
      ['boards', 'CairnBoards', 100],
      ['lists', 'CairnLists', 100],
      ['cards', 'CairnCards', 100],
      ['backgrounds', 'CairnBackgrounds', 109],
    ])
    expect(SCHEMA.filter(isLibrary).map((l) => l.key)).toEqual(['backgrounds'])
  })

  it('gives boards a 64-character Background text field', () => {
    expect(LISTS.boards.fields).toContain(FIELDS.background)
    expect(FIELDS.background).toEqual({
      internalName: 'CairnBackground',
      displayName: 'Background',
      kind: 'Text',
      maxLength: 64,
    })
  })

  it('gives the backgrounds library Credit and Archived fields', () => {
    expect(LISTS.backgrounds.fields).toEqual([FIELDS.credit, FIELDS.archived])
    expect(FIELDS.credit).toMatchObject({
      internalName: 'CairnCredit',
      kind: 'Text',
    })
  })

  it('prefixes every internal name with Cairn, unique per list', () => {
    for (const list of SCHEMA) {
      const names = list.fields.map((f) => f.internalName)
      for (const name of names) expect(name).toMatch(/^Cairn[A-Z]/)
      expect(new Set(names).size).toBe(names.length)
    }
  })

  it('points every lookup at an earlier list', () => {
    SCHEMA.forEach((list, i) => {
      const earlier = SCHEMA.slice(0, i).map((l) => l.key)
      for (const f of list.fields.filter((x) => x.kind === 'Lookup'))
        expect(earlier).toContain(f.lookupList)
    })
  })

  it('indexes the lookups', () => {
    for (const list of SCHEMA)
      for (const f of list.fields.filter((x) => x.kind === 'Lookup'))
        expect(f.indexed).toBe(true)
  })
})

describe('restName', () => {
  it('adds Id to lookup and person fields only', () => {
    const cards = SCHEMA[2]?.fields ?? []
    expect(
      Object.fromEntries(cards.map((f) => [f.internalName, restName(f)]))
    ).toEqual({
      CairnBoard: 'CairnBoardId',
      CairnList: 'CairnListId',
      CairnPosition: 'CairnPosition',
      CairnDescription: 'CairnDescription',
      CairnAssignees: 'CairnAssigneesId',
      CairnDue: 'CairnDue',
      CairnArchived: 'CairnArchived',
    })
  })
})
