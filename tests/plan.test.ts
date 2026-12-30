import test from 'node:test'
import assert from 'node:assert/strict'
import { planRepack, ueDigest } from '../desktop/plan'
import { archives, resources, managed } from '../desktop/deployment'
import type { Archive } from '../desktop/api'
const ue: Archive = {
  id: ueDigest,
  supported: true,
  name: 'UE',
  version: '3.0',
  filename: 'ue.zip',
  size: 10,
}
function item(name: string, target: string): Archive {
  return {
    ...ue,
    id: name,
    name,
    filename: name + '.zip',
    gear: {
      assets: 2,
      addedTables: 0,
      tables: 1,
      bytes: 200,
      targets: { [target]: 'item_' + target },
      nested: [],
      names: ['table/' + name],
    },
  }
}
const vest = item('Vest', '123')
const top = item('Top', '456')
const library = [ue, vest, top]
const gear = [archives[1], resources]
test('affected files include any originals being restored when dropping an enabled mod', () => {
  const first = planRepack(library, ['Vest'], [])
  assert.deepEqual(first.next, gear)
  assert.deepEqual(first.affected, gear)
  assert.equal(first.problem, undefined)
  assert.deepEqual(planRepack(library, [ue.id], []).affected, archives)
  assert.deepEqual(planRepack(library, ['Top'], [...archives]).affected, managed)
  assert.deepEqual(planRepack(library, [], gear).affected, gear)
  const plan = planRepack(library, [top.id, ue.id, vest.id], [])
  assert.deepEqual(plan.next, managed)
  assert.equal(plan.tables, 2)
  assert.equal(plan.assets, 4)
  assert.equal(plan.problem, undefined)
})
test('different archives targeting the same ID or normalized filename are both named', () => {
  const other = item('Other', '123')
  assert.match(planRepack([vest, other], ['Other', 'Vest'], []).problem!, /Other.*Vest.*item_123/)
  const variant = item('Variant', '789')
  variant.gear!.names = ['TABLE/veST']
  assert.match(planRepack([vest, variant], ['Vest', 'Variant'], []).problem!, /Vest.*Variant.*veST/)
  assert.equal(planRepack([vest, other], ['Vest'], []).problem, undefined)
})
test('an unavailable archive blocks the entire plan even with a valid selection', () => {
  assert.match(planRepack(library, [ue.id, 'Vest', 'Absent'], []).problem!, /Missing/)
  assert.match(planRepack([{ ...vest, missing: true }], ['Vest'], []).problem!, /Missing/)
  assert.match(planRepack([{ ...top, supported: false }], ['Top'], []).problem!, /unsupported/)
})

function resourceMod(name: string, root: string) {
  const mod = item(name, root)
  const gear = mod.gear!
  gear.tables = 0
  gear.assets = 16
  gear.names = ['asset/' + name]
  gear.nested = ['ABC']
  gear.targets.ABC = 'shared material'
  return mod
}
test('hair alone changes only the resources patch and retires any previously required archives', () => {
  const hair = resourceMod('Hair', '100')
  const plan = planRepack([hair], [hair.id], [])
  const styles = item('Styles', '55')
  styles.gear!.tables = 19
  styles.gear!.addedTables = 2
  const combo = planRepack([styles, hair, top], [styles.id, hair.id, top.id], [])
  assert.equal(combo.addedTables, 2)
  assert.equal(combo.tables, 20)
  assert.deepEqual(combo.next, gear)
  assert.equal(plan.problem, undefined)
  assert.equal(plan.patch, false)
  assert.deepEqual(plan.affected, [resources])
  assert.deepEqual(plan.next, [resources])
  assert.deepEqual(planRepack([hair], [hair.id], [...archives]).affected, managed)
  assert.deepEqual(planRepack([hair, top], [hair.id, top.id], []).next, gear)
  assert.deepEqual(planRepack([hair, ue], [hair.id, ue.id], []).next, managed)
  assert.deepEqual(planRepack([hair], [], [resources]).affected, [resources])
})
test('only nested-to-nested overlaps can proceed to the bridge for comparison', () => {
  const a = resourceMod('First', '100')
  const b = resourceMod('Second', '200')
  const c = item('Direct', 'ABC')
  assert.equal(planRepack([a, b], [a.id, b.id], []).problem, undefined)
  for (const ids of [
    [a.id, b.id, c.id],
    [c.id, a.id],
  ]) {
    assert.match(planRepack([a, b, c], ids, []).problem!, /both change/)
  }
  const copy = resourceMod('Copy', '100')
  assert.match(planRepack([a, copy], [a.id, copy.id], []).problem!, /First.*Copy.*item_100/)
})
test('animation-only repacks use the main patch, equipment overrides use only their verified destinations', () => {
  const animation = item('Animations', 'A0')
  Object.assign(animation.gear!, { tables: 0, assets: 0, animationRecords: 7 })
  const equipment = item('Equipment', 'B0')
  Object.assign(equipment.gear!, { tables: 0, assets: 123, mainAssets: 1 })
  const mods = [animation, equipment, ue]
  const solo = planRepack(mods, [animation.id], [resources])
  assert.deepEqual(solo.next, [archives[1]])
  assert.deepEqual(solo.affected, gear)
  assert.equal(solo.animationRecords, 7)
  assert.deepEqual(planRepack(mods, [equipment.id], []).next, gear)
  const all = planRepack(
    mods,
    mods.map((m) => m.id),
    [],
  )
  assert.deepEqual(all.next, managed)
  assert.equal(all.problem, undefined)
  assert.equal(all.mainAssets, 1)
  assert.equal(all.assets, 123)
  assert.equal(all.animationRecords, 7)
  equipment.gear!.assets = 0
  assert.deepEqual(planRepack(mods, [equipment.id], []).next, [archives[1]])
})
