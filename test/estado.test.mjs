import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, renameSync } from 'node:fs'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'

import { main } from '../src/cli.mjs'
import { estadoCommand } from '../src/estado.mjs'
import { cleanup, tempDir, write } from './helpers.mjs'

const BOM = String.fromCharCode(0xfeff)
const HEAD = `abc1234${'a'.repeat(33)}`
const OLD = `def5678${'b'.repeat(33)}`
const MERGE = 'main mergea sola cuando la CI está verde'
const T = minute => `2026-11-15T10:${String(minute).padStart(2, '0')}:00Z`

const json = value => ({ status: 0, stdout: JSON.stringify(value), stderr: '' })
const okRes = stdout => ({ status: 0, stdout, stderr: '' })
const fail = stderr => ({ status: 1, stdout: '', stderr })

const run = (name, conclusion, status = 'COMPLETED') => ({ __typename: 'CheckRun', name, workflowName: 'CI', status, conclusion: status === 'COMPLETED' ? conclusion : '', startedAt: T(0) })
const GREEN = [run('test', 'SUCCESS'), run('lint', 'SKIPPED'), run('ci-ok', 'SUCCESS')]

const prData = (number, { head = HEAD, body = 'Implementador: codex\n\nCloses #7', comments = [], reviews = [], files = ['src/a.mjs'], checks = GREEN, state = 'OPEN', mergeable = 'MERGEABLE', headRefName = 'Gagaismo/orca-stack-7' } = {}) =>
  ({ number, headRefOid: head, headRefName, body, comments, reviews, files: files.map(file => ({ path: file, additions: 1, deletions: 0 })), statusCheckRollup: checks, baseRefName: 'main', mergeable, state })
const review = (who, sha, { verdict = 'nada', at = T(5), extra = '' } = {}) => ({ body: `Revisor: ${who}\nCommit: ${sha}\n\n## BLOQUEA\n${verdict}\n\n## SUGERENCIAS\nnada\n${extra}`, submittedAt: at, state: 'COMMENTED' })
const comment = (body, at = T(5)) => ({ body, createdAt: at, author: { login: 'stack-bot' } })

let root
let home
const harness = (world = {}, config = {}) => {
  write(path.join(root, '.orca-stack.json'), JSON.stringify({ ramaBase: 'main', merge: MERGE, ...config }))
  const out = []
  const err = []
  const calls = []
  const io = {
    cwd: root,
    home,
    now: () => Date.parse('2026-11-15T12:00:00Z'),
    out: line => out.push(line),
    err: line => err.push(line),
    exists: existsSync,
    readFile: file => readFileSync(file, 'utf8'),
    writeFile: (file, text) => write(file, text),
    mkdirp: () => {},
    rename: renameSync,
    sh: (cmd, args) => {
      calls.push([cmd, ...args].join(' '))
      if (cmd === 'git' && args.includes('--git-common-dir')) return okRes(`${root}/.git\n${root}/.git\n${root}\n`)
      if (cmd === 'git' && args[0] === 'worktree' && args[1] === 'list') {
        return okRes([{ path: root, branch: 'main' }, ...(world.worktrees ?? [])].map(one => `worktree ${one.path}\nHEAD 1\nbranch refs/heads/${one.branch}\n`).join('\n'))
      }
      if (cmd === 'orca' && args[0] === 'worktree' && args[1] === 'ps') {
        return json({ ok: true, result: { worktrees: [{ path: root, branch: 'refs/heads/main', linkedPR: null }, ...(world.worktrees ?? [])].map(one => ({ path: one.path, branch: `refs/heads/${one.branch}`, linkedPR: one.linkedPR ?? null, agents: [] })) } })
      }
      if (cmd === 'orca' && args[0] === 'worktree' && args[1] === 'set') {
        if (world.cardDown) return world.cardDown
        const target = (world.worktrees ?? []).find(one => `path:${one.path}` === args[args.indexOf('--worktree') + 1])
        if (target && args.includes('--pr')) target.linkedPR = { number: Number(args[args.indexOf('--pr') + 1]), state: 'open' }
        return json({ ok: true })
      }
      if (cmd === 'git' && args[0] === 'fetch') return world.fetchDown ? fail(world.fetchDown) : okRes('')
      if (cmd === 'git' && args[0] === 'ls-tree') return okRes((world.baseFiles ?? []).map(file => `${file}\n`).join(''))
      if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'view') {
        const found = (world.prs ?? []).find(one => String(one.number) === args[2])
        return found ? json(found) : fail(`no pull requests found for branch "${args[2]}"`)
      }
      if (cmd === 'gh' && args[0] === 'api') {
        const logArg = args.find(arg => /\/actions\/jobs\/(\d+)\/logs/.test(arg))
        if (logArg) {
          world.jobLogCalls = [...(world.jobLogCalls ?? []), args.join(' ')]
          const jobId = /\/actions\/jobs\/(\d+)\/logs/.exec(logArg)[1]
          const entry = world.jobLogs?.[jobId]
          if (typeof entry === 'function') return entry(args)
          if (entry === undefined) return fail('gh: Not Found (HTTP 404)')
          if (typeof entry === 'string') return okRes(entry)
          return entry
        }
        const commitArg = args.find(arg => /\/commits\/([0-9a-f]+)$/i.test(arg))
        if (commitArg) {
          const sha = /\/commits\/([0-9a-f]+)$/i.exec(commitArg)[1]
          world.commitCalls = [...(world.commitCalls ?? []), args.join(' ')]
          if (world.commits && Object.hasOwn(world.commits, sha)) {
            const entry = world.commits[sha]
            if (typeof entry === 'function') return entry(args)
            if (typeof entry === 'string') return okRes(entry)
            return entry
          }
          return json({ sha, committer: { login: 'Gagaismo' }, commit: { verification: { verified: false } }, parents: [] })
        }
        if (world.baseConfig === undefined) return fail('gh: Not Found (HTTP 404)')
        world.apiCalls = [...(world.apiCalls ?? []), args.join(' ')]
        return okRes(world.baseConfig)
      }
      if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'list' && args.includes('all')) return json(world.allPrs ?? [])
      if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'list' && args.includes('number,headRefName,body,files')) return world.openDown ? fail(world.openDown) : json((world.prs ?? []).filter(one => one.state === 'OPEN'))
      if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'list') return json((world.prs ?? []).filter(one => one.state === 'OPEN').map(one => ({ number: one.number })))
      if (cmd === 'gh' && args[0] === 'issue' && args[1] === 'view') return json({ state: (world.issueStates ?? {})[args[2]] ?? 'OPEN' })
      return fail(`unexpected call: ${cmd} ${args.join(' ')}`)
    },
  }

  return { io, out, err, calls }
}
const cards = h => h.calls.filter(call => call.startsWith('orca worktree set'))
const estado = (h, prs, flags = {}) => estadoCommand(flags, prs, h.io)
const one = h => {
  assert.equal(h.out.length, 1, h.out.join('\n'))
  return JSON.parse(h.out[0])
}

describe('orca-stack estado (S1, #366)', () => {
  before(() => {
    root = tempDir('estado-root')
    home = tempDir('estado-home')
  })
  after(() => {
    cleanup(root)
    cleanup(home)
  })

  test('single-agent Pi accepts a model-labelled review even without a cross-family worker', async () => {
    const body = 'Implementador: pi\n\nCloses #161'
    const extra = '## Cobertura\nLeído: src/a.mjs\nSin leer: nada'
    const reviews = [review('subagente (gpt-6.3-astra)', HEAD, { extra })]
    for (const usa of [['pi'], ['agy', 'codex', 'pi']]) {
      const agentes = { usa, pi: { review: null } }
      for (const options of [{}, { review: 'subagente', riesgo: ['src/a.mjs'] }]) {
        const h = harness({ prs: [prData(207, { body, reviews })] }, { modo: 'un-agente', agentes, ...options })
        assert.equal(await estado(h, ['207'], { json: true }), 0)
        assert.deepEqual(one(h), { pr: 207, head: HEAD, ok: true, falta: [], merge: MERGE })
        assert.deepEqual(h.err, [])
      }
    }
  })

  test('a Pi PR still requires an eligible independent review with current risk coverage and green CI', async () => {
    const body = 'Implementador: pi\n\nCloses #161'
    const who = 'subagente (gpt-6.3-astra)'
    const clean = review(who, HEAD, { extra: '## Cobertura\nLeído: src/a.mjs\nSin leer: nada' })
    for (const { options, reviews, checks, gate } of [
      { options: { modo: 'multiagente' }, gate: '(d)' },
      { options: { review: 'humano' }, gate: '(d)' },
      { options: { agentes: { pi: { review: 'rdd' } } }, gate: '(d)' },
      { reviews: [review('subagente', HEAD)], gate: '(d)' },
      { reviews: [review(who, OLD)], gate: '(d)' },
      { reviews: [review(who, HEAD.slice(0, 7))], gate: '(d)' },
      { reviews: [review(who, HEAD, { extra: '## Cobertura\nSin leer: src/a.mjs' })], gate: '(d)' },
      { reviews: [clean, review(who, HEAD, { verdict: '1. Missing mobile QA' })], gate: '(d)' },
      { checks: [run('test', 'FAILURE')], gate: '(c)' },
    ]) {
      const pr = prData(207, { body, reviews: reviews ?? [clean], checks })
      const h = harness({ prs: [pr] }, { modo: 'un-agente', riesgo: ['src/a.mjs'], ...options })
      assert.equal(await estado(h, ['207'], { json: true }), 1)
      const result = one(h)
      assert.equal(result.ok, false)
      assert.ok(result.falta.some(reason => reason.startsWith(gate)))
      assert.deepEqual(h.err, [])
    }
  })

  test('single-agent status counts the current model-labelled review for a covered risk path', async () => {
    const reviews = [review('pi', OLD), review('subagente (gpt-6.3-astra)', HEAD, { extra: '## Cobertura\nLeído: src/a.mjs\nSin leer: nada' })]
    const world = { prs: [prData(178, { body: 'Implementador: agy\n\nCloses #166', reviews })] }
    const h = harness(world, { modo: 'un-agente' })
    assert.equal(await estado(h, ['178'], { json: true }), 0)
    assert.deepEqual(one(h), { pr: 178, head: HEAD, ok: true, falta: [], merge: MERGE })
    assert.deepEqual(h.err, [])

    const risky = harness(world, { modo: 'un-agente', review: 'subagente', riesgo: ['src/a.mjs'] })
    assert.equal(await estado(risky, ['178'], { json: true }), 0)
    assert.deepEqual(one(risky), { pr: 178, head: HEAD, ok: true, falta: [], merge: MERGE })
    assert.deepEqual(risky.err, [])
  })

  test('a current single-agent blocker takes precedence over an older Pi review', async () => {
    const reviews = [review('pi', OLD), review('subagente (gpt-6.3-astra)', HEAD, { verdict: '1. Conflicting content types' })]
    const world = { prs: [prData(179, { reviews })] }
    const h = harness(world, { modo: 'un-agente' })
    assert.equal(await estado(h, ['179'], { json: true }), 1)
    const reason = '(a) el review de subagente sobre abc1234 tiene bloqueos'
    assert.deepEqual(one(h), { pr: 179, head: HEAD, ok: false, falta: [reason], merge: MERGE })
    assert.deepEqual(h.err, [])

    const human = harness(world, { modo: 'un-agente' })
    assert.equal(await estado(human, ['179']), 1)
    assert.deepEqual(human.out, [`#179 #7 codex head=abc1234 ci=green review=subagente@abc1234:bloquea riesgo=no falta=${reason}`])
    assert.deepEqual(human.err, [])
  })

  test('a model-labelled subagent cannot authorize a human or multi-agent review', async () => {
    const reviews = [review('pi', OLD), review('subagente (gpt-6.3-astra)', HEAD)]
    for (const config of [{ modo: 'un-agente', review: 'humano' }, { modo: 'multiagente' }]) {
      const h = harness({ prs: [prData(179, { reviews })] }, config)
      assert.equal(await estado(h, ['179'], { json: true }), 1)
      assert.deepEqual(one(h), { pr: 179, head: HEAD, ok: false, falta: ['(b) el review de pi nombra el commit def5678, no el head abc1234'], merge: MERGE })
      assert.deepEqual(h.err, [])
    }
  })

  test('a risk review must cover the current head and cannot clear a current blocker', async () => {
    const who = 'subagente (gpt-6.3-astra)'
    const config = { modo: 'un-agente', riesgo: ['src/a.mjs'] }
    for (const reviews of [
      [review(who, OLD)],
      [review(who, HEAD.slice(0, 7))],
      [review(who, HEAD, { extra: '## Cobertura\nSin leer: src/a.mjs' })],
      [review('pi', HEAD, { verdict: '1. Regression' }), review(who, HEAD)],
    ]) {
      const h = harness({ prs: [prData(178, { reviews })] }, config)
      assert.equal(await estado(h, ['178'], { json: true }), 1)
      const result = one(h)
      assert.equal(result.ok, false)
      assert.ok(result.falta.some(reason => reason.startsWith('(d) ')))
      assert.deepEqual(h.err, [])
    }
  })

  test('S1 / #366 Rule 1: a clean review on the head, green CI and no riesgo path: ok, exit 0, exact JSON and human line', async () => {
    const world = { prs: [prData(70, { reviews: [review('agy', HEAD)] })] }
    const h = harness(world)
    assert.equal(await estado(h, ['70'], { json: true }), 0)
    assert.deepEqual(h.out, [JSON.stringify({ pr: 70, head: HEAD, ok: true, falta: [], merge: MERGE })])
    assert.deepEqual(h.err, [])
    assert.ok(h.calls.includes('gh pr view 70 --json number,headRefOid,headRefName,body,comments,reviews,files,statusCheckRollup,baseRefName,mergeable,state,url'))

    const human = harness(world)
    assert.equal(await estado(human, ['70']), 0)
    assert.deepEqual(human.out, ['#70 #7 codex head=abc1234 ci=green review=agy@abc1234 riesgo=no falta='])
  })

  test('S1 negative / #366 Rule 2: a review that names an older commit gives ok:false naming it, review=stale, exit 1', async () => {
    const world = { prs: [prData(70, { reviews: [review('agy', OLD)] })] }
    const h = harness(world)
    assert.equal(await estado(h, ['70'], { json: true }), 1)
    assert.deepEqual(one(h), { pr: 70, head: HEAD, ok: false, falta: ['(b) el review de agy nombra el commit def5678, no el head abc1234'], merge: MERGE })

    const human = harness(world)
    assert.equal(await estado(human, ['70']), 1)
    assert.deepEqual(human.out, ['#70 #7 codex head=abc1234 ci=green review=stale riesgo=no falta=(b) el review de agy nombra el commit def5678, no el head abc1234'])
  })

  test('S9: a review led by a BOM with the sha in backticks counts; a quoted review and the implementer\'s own review do not', async () => {
    const bom = { body: `${BOM}Revisor: agy\nCommit: \`${HEAD}\`\n\n## BLOQUEA\nnada`, submittedAt: T(5) }
    const h = harness({ prs: [prData(70, { reviews: [bom] })] })
    assert.equal(await estado(h, ['70'], { json: true }), 0)
    assert.equal(one(h).ok, true)

    const quoted = { body: `> Revisor: agy\n> Commit: ${HEAD}\n>\n> ## BLOQUEA\n> nada`, submittedAt: T(5) }
    const missing = harness({ prs: [prData(70, { reviews: [quoted, review('codex', HEAD)] })] })
    assert.equal(await estado(missing, ['70'], { json: true }), 1)
    assert.deepEqual(one(missing).falta, ['(a) falta un review sin bloqueos sobre abc1234 de alguien que no sea codex'])
  })

  test('S1 (a): a review with blockers on the head is named; Verificado por main or Decidido por main on the head settles it', async () => {
    const blocked = harness({ prs: [prData(70, { reviews: [review('agy', HEAD, { verdict: '1. Falta el test del borde vacío' })] })] })
    assert.equal(await estado(blocked, ['70'], { json: true }), 1)
    assert.deepEqual(one(blocked).falta, ['(a) el review de agy sobre abc1234 tiene bloqueos'])

    for (const marker of [`Verificado por main: hallazgos 1 corregidos en ${HEAD}`, 'Decidido por main: hallazgo 1 — es un falso positivo']) {
      const settled = harness({ prs: [prData(70, {
        reviews: [review('agy', OLD, { verdict: '1. Falta el test del borde vacío', at: T(1) })],
        comments: [comment(`${BOM}${marker}\nCommit: ${HEAD}`, T(9))],
      })] })
      assert.equal(await estado(settled, ['70']), 0, marker)
      assert.deepEqual(settled.out, ['#70 #7 codex head=abc1234 ci=green review=main@abc1234 riesgo=no falta='])
    }

    const noImplementer = harness({ prs: [prData(70, { body: 'Closes #7', reviews: [review('agy', HEAD)] })] })
    assert.equal(await estado(noImplementer, ['70'], { json: true }), 1)
    assert.deepEqual(one(noImplementer).falta, ['(a) el body del PR no tiene una línea Implementador: <agente>'])
  })

  test('issue 385 Rule 1: qualified nada is explained in both review paths', async () => {
    for (const waived of [false, true]) {
      const world = { prs: [prData(70, { body: 'Implementador: codex\n\n## Evidencia', reviews: [review('agy', HEAD, { verdict: 'Nada identificado en la cobertura parcial' })] })], ...(waived ? { baseConfig: JSON.stringify({ reviewParaMerge: false }) } : {}) }
      const h = harness(world)
      assert.equal(await estado(h, ['70'], { json: true }), 1)
      assert.deepEqual(one(h).falta, ['(a) el review de agy sobre abc1234 no dice "nada" solo en ## BLOQUEA: "Nada identificado en la cobertura parcial"'])
    }
  })
  test('issue 385 Rule 2: risk explains qualified nada and keeps the risk guidance', async () => {
    const h = harness({ prs: [prData(70, { files: ['src/auth/login.mjs'], reviews: [review('agy', HEAD, { verdict: 'nada identificado en la cobertura parcial' })] })] }, { riesgo: ['src/auth/**'] })
    assert.equal(await estado(h, ['70'], { json: true }), 1)
    assert.ok(one(h).falta.some(line => line.includes('sobre el commit abc1234 no dice "nada" solo en ## BLOQUEA: "nada identificado en la cobertura parcial". En una ruta de riesgo un bloqueo no se salda con "Decidido por main"')))
  })
  test('issue 385 Rule 3: verdicts over 80 characters are shortened', async () => {
    for (const verdict of ['nada (no blockers established within the partial coverage above)', `nada ${'x'.repeat(74)}\u{1f600}x`, `nada ${'\u{1f600}'.repeat(40)}`]) {
      const chars = Array.from(verdict)
      const quote = `"${chars.length > 80 ? chars.slice(0, 80).join('') + '\u2026' : verdict}"`
      const h = harness({ prs: [prData(70, { files: ['src/auth/login.mjs'], reviews: [review('agy', HEAD, { verdict })] })] }, { riesgo: ['src/auth/**'] })
      assert.equal(await estado(h, ['70'], { json: true }), 1)
      const falta = one(h).falta
      assert.ok(falta.some(line => line.startsWith('(a)') && line.endsWith(quote)))
      assert.ok(falta.some(line => line.startsWith('(d)') && line.includes(`${quote}. En una ruta de riesgo`)))
    }
  })
  test('issue 385 Rule 4: numbered findings still report blockers', async () => {
    const h = harness({ prs: [prData(70, { reviews: [review('agy', HEAD, { verdict: '1. api/x.go:10 (introducido, test, implementaci\u00f3n): ...' })] })] })
    assert.equal(await estado(h, ['70'], { json: true }), 1)
    assert.deepEqual(one(h).falta, ['(a) el review de agy sobre abc1234 tiene bloqueos'])
  })
  test('issue 385 Rule 5: exact nada is clean and other verdicts remain blockers', async () => {
    for (const verdict of ['nada', 'Nada', 'ninguno']) {
      const h = harness({ prs: [prData(70, { reviews: [review('agy', HEAD, { verdict })] })] })
      assert.equal(await estado(h, ['70'], { json: true }), verdict === 'ninguno' ? 1 : 0)
      assert.deepEqual(one(h).falta, verdict === 'ninguno' ? ['(a) el review de agy sobre abc1234 tiene bloqueos'] : [])
    }
  })
  test('S1 (c): a red, a pending or a missing check gives ok:false with ci=red, pending and no checks', async () => {
    const cases = [
      [[run('test', 'FAILURE'), run('ci-ok', 'SUCCESS')], 'red', '(c) CI roja: test=FAILURE'],
      [[run('test', '', 'IN_PROGRESS'), run('ci-ok', 'SUCCESS')], 'pending', '(c) CI pendiente: test'],
      [[], 'pending', '(c) el head no tiene checks'],
    ]
    for (const [checks, ci, falta] of cases) {
      const h = harness({ prs: [prData(70, { checks, reviews: [review('agy', HEAD)] })] })
      assert.equal(await estado(h, ['70']), 1)
      assert.deepEqual(h.out, [`#70 #7 codex head=abc1234 ci=${ci} review=agy@abc1234 riesgo=no falta=${falta}`])
    }
  })

  test('S1 RDD mode: a pi review requested with RDD: on the head counts; an unrequested one does not; Sin review: needs the head and ## Evidencia', async () => {
    const config = { agentes: { usa: ['claude', 'codex', 'agy', 'pi'], pi: { review: 'rdd' } } }
    const body = 'Implementador: pi\n\nCloses #7\n\n## Evidencia\n| Regla | Test |'
    const rddReview = { body: `Revisor: pi (RDD: risk, resilience)\nCommit: ${HEAD}\n\n## BLOQUEA\nnada`, submittedAt: T(6) }
    const request = comment(`RDD: ${HEAD.slice(0, 7)} (resilience,risk)`, T(4))

    const requested = harness({ prs: [prData(70, { body, comments: [request], reviews: [rddReview] })] }, config)
    assert.equal(await estado(requested, ['70']), 0)
    assert.deepEqual(requested.out, ['#70 #7 pi head=abc1234 ci=green review=pi(RDD:resilience,risk)@abc1234 riesgo=no falta='])

    const unrequested = harness({ prs: [prData(70, { body, reviews: [rddReview] })] }, config)
    assert.equal(await estado(unrequested, ['70'], { json: true }), 1)
    assert.deepEqual(one(unrequested).falta, ['(a) falta un review sin bloqueos sobre abc1234 de alguien que no sea pi (o un review RDD pedido con RDD:, o un Sin review:)'])

    const pending = harness({ prs: [prData(70, { body, comments: [request] })] }, config)
    assert.equal(await estado(pending, ['70']), 1)
    assert.match(pending.out[0], / review=rdd-pedido\(resilience,risk\)@abc1234 /)

    const sinReview = harness({ prs: [prData(70, { body, comments: [comment(`Sin review: cambio de una línea en docs\nCommit: ${HEAD}`)] })] }, config)
    assert.equal(await estado(sinReview, ['70'], { json: true }), 0)
    const stale = harness({ prs: [prData(70, { body, comments: [comment(`Sin review: cambio de una línea en docs\nCommit: ${OLD}`)] })] }, config)
    assert.equal(await estado(stale, ['70'], { json: true }), 1)
    assert.deepEqual(one(stale).falta, ['(b) el Sin review: nombra el commit def5678, no el head abc1234'])
    const noEvidence = harness({ prs: [prData(70, { body: 'Implementador: pi', comments: [comment(`Sin review: trivial\nCommit: ${HEAD}`)] })] }, config)
    assert.equal(await estado(noEvidence, ['70'], { json: true }), 1)
    assert.deepEqual(one(noEvidence).falta, ['(a) el Sin review: necesita ## Evidencia en el body del PR'])
  })

  test('#388 Preserve: a pi PR on riesgo falls back to RDD while a hasta with a time blocks the only other agent, and suggests it once the time passed', async () => {
    const files = ['src/auth/login.mjs']
    const piBody = 'Implementador: pi\n\nCloses #7'
    const config = hasta => ({ riesgo: ['src/auth/'], agentes: { usa: ['codex', 'pi'] }, guardia: { bloquear: [{ agente: 'codex', hasta }] } })
    const blocked = harness({ prs: [prData(70, { body: piBody, files })] }, config('2026-11-17T09:30'))
    assert.equal(await estado(blocked, ['70'], { json: true }), 1)
    const risk = h => one(h).falta.find(line => line.startsWith('(d)'))
    assert.ok(risk(blocked).includes('Corré `orca-stack rebote 70 --rdd risk`'), risk(blocked))
    const lifted = harness({ prs: [prData(70, { body: piBody, files })] }, config('2026-11-14T09:30'))
    assert.equal(await estado(lifted, ['70'], { json: true }), 1)
    assert.ok(risk(lifted).endsWith('Corré `orca-stack revisar 70 codex`.'), risk(lifted))
  })

  test('S1 (d): a riesgo path needs the second review riskDeny asks for; riesgo=yes', async () => {
    const config = { riesgo: ['src/auth/'] }
    const files = ['src/auth/login.mjs', 'README.md']
    const h = harness({ prs: [prData(70, { files, reviews: [review('agy', HEAD)] })] }, config)
    assert.equal(await estado(h, ['70']), 1)
    assert.deepEqual(h.out, ['#70 #7 codex head=abc1234 ci=green review=agy@abc1234 riesgo=yes falta=(d) PR #70 toca una ruta de riesgo (src/auth/login.mjs): falta un review de pi sobre el commit abc1234. Corré `orca-stack revisar 70 pi` y mergeá cuando el review esté limpio.'])

    const both = harness({ prs: [prData(70, { files, reviews: [review('agy', HEAD), review('pi', HEAD)] })] }, config)
    assert.equal(await estado(both, ['70'], { json: true }), 0)

    // ADR 0006 (#488): written by pi: one clean review of a family other than pi's (claude) from the roster.
    const piBody = 'Implementador: pi\n\nCloses #7'
    const piConfig = { ...config, agentes: { usa: ['claude', 'codex', 'agy', 'pi'] } }
    const noReview = harness({ prs: [prData(70, { body: piBody, files })] }, piConfig)
    assert.equal(await estado(noReview, ['70'], { json: true }), 1)
    assert.ok(one(noReview).falta.some(line => line.startsWith('(d)') && line.includes('Corré `orca-stack revisar 70 agy`.')), one(noReview).falta.join('\n'))
    const oneFamily = harness({ prs: [prData(70, { body: piBody, files, reviews: [review('codex', HEAD)] })] }, piConfig)
    assert.equal(await estado(oneFamily, ['70'], { json: true }), 0)

    // On a riesgo path, Decidido por main does not settle a blocker of the head.
    const decided = harness({ prs: [prData(70, { files, reviews: [review('agy', HEAD), review('pi', HEAD, { verdict: '1. Token sin expirar' })], comments: [comment(`Decidido por main: 1 — aceptado\nCommit: ${HEAD}`, T(9))] })] }, config)
    assert.equal(await estado(decided, ['70'], { json: true }), 1)
    assert.match(one(decided).falta.join('\n'), /\(d\) PR #70 toca una ruta de riesgo \(src\/auth\/login\.mjs\) y el review de pi sobre el commit abc1234 tiene bloqueos/)
  })

  describe('#465: the RDD out-of-budget marker on riesgo', () => {
    const config = { riesgo: ['src/auth/'], agentes: { usa: ['claude', 'codex', 'agy', 'pi'], preguntarAntes: [], pi: { review: 'rdd' } } }
    const files = ['src/auth/login.mjs']
    const body = 'Implementador: pi\n\nCloses #7\n\n## Evidencia\n| Regla | Test |'
    const request = comment(`RDD: ${HEAD.slice(0, 7)} (risk)`, T(4))
    const stop = (sha = HEAD.slice(0, 7), at = T(6), extra = '') => comment(`${BOM}RDD fuera de presupuesto: ${sha} (lens_context_budget_exceeded)\n\nEl RDD se detuvo.${extra}`, at)
    const crossed = [review('codex', HEAD, { at: T(8) }), review('agy', HEAD, { at: T(9) })]
    const rddDeny =
      '(d) PR #70 toca una ruta de riesgo (src/auth/login.mjs) y lo escribió pi en modo RDD: falta un review RDD limpio de pi con la lente risk sobre el commit abc1234 ' +
      'o, si el RDD no entró en el presupuesto, un review limpio de un agente del roster de otra familia distinta de la de pi; eso último cuenta solo con un comentario cuya primera línea es ' +
      '"RDD fuera de presupuesto: abc1234 (<motivo>)", publicado después de tu pedido RDD: sobre ese commit, y sin él los reviews de otras familias no lo reemplazan. ' +
      'Corré `orca-stack rebote 70 --rdd risk` (podés sumar lentes).'

    test('R3: after main\'s RDD: request, a comment whose first line is RDD fuera de presupuesto: on the head lets one clean review of another family clear (d)', async () => {
      const fallback = harness({ prs: [prData(70, { body, files, comments: [request, stop()], reviews: [crossed[0]] })] }, config)
      assert.equal(await estado(fallback, ['70'], { json: true }), 0)
      assert.deepEqual(fallback.out, [JSON.stringify({ pr: 70, head: HEAD, ok: true, falta: [], merge: MERGE })])

      const none = harness({ prs: [prData(70, { body, files, comments: [request, stop()], reviews: [] })] }, config)
      assert.equal(await estado(none, ['70'], { json: true }), 1)
      assert.ok(one(none).falta.some(line => line.startsWith('(d)') && line.includes('Corré `orca-stack revisar 70 agy`.')), one(none).falta.join('\n'))
    })

    test('R4: a Consulta: pi with the marker line, the marker on another head, before the request, with no request, or inside a review does not count', async () => {
      const negatives = {
        'Consulta: pi with the marker line': [request, comment(`Consulta: pi\n\nEl RDD se detuvo.\nRDD fuera de presupuesto: ${HEAD.slice(0, 7)} (lens_context_budget_exceeded)`, T(6))],
        'older head': [request, stop(OLD.slice(0, 7))],
        'before the request': [stop(HEAD.slice(0, 7), T(3)), request],
        'no request': [stop()],
        'inside a review': [request, stop(HEAD.slice(0, 7), T(6), '\n\n## BLOQUEA\nnada')],
        'inside a Revisor: body': [request, comment(`RDD fuera de presupuesto: ${HEAD} (lens_context_budget_exceeded)\nRevisor: codex`, T(6))],
      }
      for (const [name, comments] of Object.entries(negatives)) {
        const h = harness({ prs: [prData(70, { body, files, comments, reviews: crossed })] }, config)
        assert.equal(await estado(h, ['70'], { json: true }), 1, name)
        assert.deepEqual(one(h).falta, [rddDeny], name)
      }
    })
  })

  test('S12: a partial review counts only when no Sin leer: path is riesgo; a partial review without ## Cobertura does not count', async () => {
    const config = { riesgo: ['src/auth/'] }
    const files = ['src/auth/login.mjs', 'docs/x.md']
    const cobertura = sinLeer => `\n## Cobertura\nLeído: src/auth/login.mjs\nSin leer:\n- ${sinLeer}\n`
    const skippedRisk = harness({ prs: [prData(70, { files, reviews: [review('agy', HEAD), review('pi', HEAD, { extra: cobertura('`src/auth/login.mjs`') })] })] }, config)
    assert.equal(await estado(skippedRisk, ['70'], { json: true }), 1)
    assert.deepEqual(one(skippedRisk).falta, ['(d) PR #70 toca una ruta de riesgo (src/auth/login.mjs): falta un review de pi sobre el commit abc1234. Corré `orca-stack revisar 70 pi` y mergeá cuando el review esté limpio.'])

    const skippedDocs = harness({ prs: [prData(70, { files, reviews: [review('agy', HEAD), review('pi', HEAD, { extra: cobertura('docs/x.md') })] })] }, config)
    assert.equal(await estado(skippedDocs, ['70'], { json: true }), 0)

    const partial = harness({ prs: [prData(70, { reviews: [review('agy', HEAD, { extra: 'Review parcial: solo leí src/a.mjs.' })] })] })
    assert.equal(await estado(partial, ['70'], { json: true }), 1)
    assert.deepEqual(one(partial).falta, ['(a) falta un review sin bloqueos sobre abc1234 de alguien que no sea codex', '(a) el review de agy es parcial y no tiene ## Cobertura: no cuenta'])
  })

  test('S11: an added migration whose number is not above the highest on origin/<base> is named, with the review body main publishes', async () => {
    const config = { migraciones: { glob: 'db/migrations/*.sql', numero: '^(\\d+)_' } }
    const baseFiles = ['db/migrations/00011_users.sql', 'db/migrations/00012_roles.sql', 'db/migrations/README.md']
    const world = { baseFiles, prs: [prData(70, { files: ['db/migrations/00012_cuotas.sql', 'db/migrations/00011_users.sql', 'src/a.mjs'], reviews: [review('agy', HEAD)] })] }
    const h = harness(world, config)
    assert.equal(await estado(h, ['70']), 1)
    assert.ok(h.calls.includes('git fetch origin main'))
    assert.ok(h.calls.includes('git ls-tree -r --name-only origin/main -- db/migrations'))
    assert.deepEqual(h.out, [
      '#70 #7 codex head=abc1234 ci=green review=agy@abc1234 riesgo=no falta=migración db/migrations/00012_cuotas.sql (12) no es mayor que 12 en main',
      'Comentario para publicar en el PR #70 (gh pr comment 70 --body-file <archivo>), para rebotarlo con orca-stack rebote 70:',
      `Revisor: main (migraciones)\nCommit: ${HEAD}\n\n## BLOQUEA\n1. migración db/migrations/00012_cuotas.sql (12) no es mayor que 12 en main: renumerala a 00013 (renombrá el archivo y lo que lo nombre) para que corra después de las de main.\n\n## SUGERENCIAS\nnada`,
    ])

    const js = harness(world, config)
    assert.equal(await estado(js, ['70'], { json: true }), 1)
    assert.deepEqual(one(js).falta, ['migración db/migrations/00012_cuotas.sql (12) no es mayor que 12 en main'])
    assert.match(js.err.join('\n'), /Revisor: main \(migraciones\)/)

    const above = harness({ ...world, prs: [prData(70, { files: ['db/migrations/00013_cuotas.sql'], reviews: [review('agy', HEAD)] })] }, config)
    assert.equal(await estado(above, ['70'], { json: true }), 0)

    const blind = harness({ ...world, fetchDown: 'fatal: unable to access' }, config)
    assert.equal(await estado(blind, ['70'], { json: true }), 1)
    assert.deepEqual(one(blind).falta, ['no pude leer las migraciones de origin/main: fatal: unable to access'])
  })

  test('S1: several PRs print a JSON array; without arguments every open PR on ramaBase; a merged PR only when named', async () => {
    const world = { prs: [prData(70, { reviews: [review('agy', HEAD)] }), prData(71, { reviews: [review('agy', OLD)] }), prData(72, { state: 'MERGED', reviews: [review('agy', HEAD)] })] }
    const h = harness(world, { merge: undefined })
    assert.equal(await estado(h, ['70', '#72'], { json: true }), 1)
    assert.deepEqual(JSON.parse(h.out.join('\n')), [
      { pr: 70, head: HEAD, ok: true, falta: [], merge: null },
      { pr: 72, head: HEAD, ok: false, falta: ['el PR está mergeado'], merge: null },
    ])

    const all = harness(world)
    assert.equal(await estado(all, []), 1)
    assert.ok(all.calls.includes('gh pr list --state open --base main --json number --limit 100'))
    assert.deepEqual(all.out.map(line => line.split(' ')[0]), ['#70', '#71'])

    const allOk = harness({ prs: [world.prs[0]] })
    assert.equal(await estado(allOk, [], { json: true }), 0)
    assert.deepEqual(JSON.parse(allOk.out.join('\n')), [{ pr: 70, head: HEAD, ok: true, falta: [], merge: MERGE }])
  })

  test('S1 errors: an unreadable PR fails with the gh error; a non-number is refused before any call', async () => {
    const h = harness({ prs: [] })
    await assert.rejects(estado(h, ['99'], { json: true }), /No pude leer el PR #99 con gh pr view: no pull requests found/)
    assert.deepEqual(h.out, [])
    const typo = harness({ prs: [] })
    await assert.rejects(estado(typo, ['abc']), /Uso: orca-stack estado \[<pr>\.\.\.\] \[--json\]/)
    assert.deepEqual(typo.calls, [])
  })

  test('CLI: estado is wired with --json and the help names its contract', async () => {
    const h = harness({ prs: [prData(70, { reviews: [review('agy', HEAD)] })] })
    assert.equal(await main(['estado', '70', '--json'], h.io), 0)
    assert.deepEqual(h.out, [JSON.stringify({ pr: 70, head: HEAD, ok: true, falta: [], merge: MERGE })])
  })
})

describe('orca-stack estado: reviewParaMerge (#377)', () => {
  before(() => {
    root = tempDir('estado-377-root')
    home = tempDir('estado-377-home')
  })
  after(() => {
    cleanup(root)
    cleanup(home)
  })
  const EVIDENCIA = ['Implementador: claude', '', '## Evidencia', '', '| Rule | Test |', '| --- | --- |', '| R1 | `x` |', ''].join('\n')
  const WAIVED = JSON.stringify({ ramaBase: 'main', reviewParaMerge: false })

  test('#377 Rule 1/2: reviewParaMerge false on the base branch on GitHub, green CI and ## Evidencia: ok with no review, read with gh api on the PR base', async () => {
    const world = { prs: [prData(80, { body: EVIDENCIA })], baseConfig: WAIVED }
    const h = harness(world)
    assert.equal(await estado(h, ['80'], { json: true }), 0)
    assert.deepEqual(one(h), { pr: 80, head: HEAD, ok: true, falta: [], merge: MERGE })
    assert.deepEqual(world.apiCalls, ['api -H Accept: application/vnd.github.raw+json repos/{owner}/{repo}/contents/.orca-stack.json?ref=main'])
  })

  test('#377 Rule 2 negative: a local .orca-stack.json saying false does not waive the review when the base on GitHub does not', async () => {
    const world = { prs: [prData(81, { body: EVIDENCIA })], baseConfig: JSON.stringify({ ramaBase: 'main' }) }
    const h = harness(world, { reviewParaMerge: false })
    assert.equal(await estado(h, ['81'], { json: true }), 1)
    assert.deepEqual(one(h).falta, [`(a) falta un review sin bloqueos sobre ${HEAD.slice(0, 7)} de alguien que no sea claude`])
  })

  test('#377 Rule 3 negative: with the waiver, red CI, a body without ## Evidencia, a blocking review on the head and an uncovered riesgo path still give ok:false', async () => {
    const red = { prs: [prData(82, { body: EVIDENCIA, checks: [run('test', 'FAILURE')] })], baseConfig: WAIVED }
    const hRed = harness(red)
    assert.equal(await estado(hRed, ['82'], { json: true }), 1)
    assert.ok(one(hRed).falta.some(item => item.startsWith('(c) ')), hRed.out[0])

    const bare = { prs: [prData(83, { body: 'Implementador: claude' })], baseConfig: WAIVED }
    const hBare = harness(bare)
    assert.equal(await estado(hBare, ['83'], { json: true }), 1)
    assert.deepEqual(one(hBare).falta, ['(a) reviewParaMerge: false en la base necesita ## Evidencia en el body del PR'])

    const blocked = { prs: [prData(84, { body: EVIDENCIA, reviews: [review('codex', HEAD, { verdict: '- src/a.mjs:3 rompe X' })] })], baseConfig: WAIVED }
    const hBlocked = harness(blocked)
    assert.equal(await estado(hBlocked, ['84'], { json: true }), 1)
    assert.deepEqual(one(hBlocked).falta, [`(a) el review de codex sobre ${HEAD.slice(0, 7)} tiene bloqueos`])

    const risky = { prs: [prData(85, { body: EVIDENCIA.replace('claude', 'codex'), files: ['auth/store.go'] })], baseConfig: JSON.stringify({ ramaBase: 'main', reviewParaMerge: false, riesgo: ['auth/**'] }) }
    const hRisky = harness(risky, { riesgo: ['auth/**'] })
    assert.equal(await estado(hRisky, ['85'], { json: true }), 1)
    assert.ok(one(hRisky).falta.some(item => item.startsWith('(d) ')), hRisky.out[0])
  })

  test('#377 Rule 2 hardening: the config is read from the PR\'s own repository with the base escaped, and with the waiver the committed riesgo also counts', async () => {
    const pr = { ...prData(87, { body: EVIDENCIA, files: ['auth/store.go'] }), url: 'https://github.com/Owner/Repo/pull/87', baseRefName: 'a&ref=main' }
    const world = { prs: [pr], baseConfig: JSON.stringify({ reviewParaMerge: false, riesgo: ['auth/**'] }) }
    const h = harness(world, { riesgo: [] })
    assert.equal(await estado(h, ['87'], { json: true }), 1)
    assert.deepEqual(world.apiCalls, ['api -H Accept: application/vnd.github.raw+json repos/Owner/Repo/contents/.orca-stack.json?ref=a%26ref%3Dmain'])
    assert.ok(one(h).falta.some(item => item.startsWith('(d) ')), 'emptying riesgo in the local checkout does not drop the committed riesgo review')
  })

  test('#377 Rule 4: gh api failing or returning invalid JSON keeps the full step 7 and does not error', async () => {
    for (const baseConfig of [undefined, '{not json']) {
      const world = { prs: [prData(86, { body: EVIDENCIA })], baseConfig }
      const h = harness(world)
      assert.equal(await estado(h, ['86'], { json: true }), 1)
      assert.deepEqual(one(h).falta, [`(a) falta un review sin bloqueos sobre ${HEAD.slice(0, 7)} de alguien que no sea claude`])
    }
  })
})

describe('main-autonomo-2 S2: estado orders migrations by reservation', () => {
  const CONFIG = { migraciones: { glob: 'db/migrations/*.sql', numero: String.raw`^(\d+)_` } }
  const BASE = ['db/migrations/00011_users.sql', 'db/migrations/00012_roles.sql']
  const registry = () => path.join(root, '.git', 'orca-stack', 'migraciones.json')
  const reserved = reservas => write(registry(), JSON.stringify({ reservas }))
  const pr = (number, issue, files) => prData(number, { body: `Implementador: codex\n\nCloses #${issue}`, files, reviews: [review('agy', HEAD)] })
  before(() => {
    root = tempDir('estado-mig-root')
    home = tempDir('estado-mig-home')
  })
  after(() => {
    cleanup(root)
    cleanup(home)
  })

  test('S2: another open PR adding a lower migration makes this one wait for its merge; the lower one is ok; one gh pr list for both', async () => {
    reserved({ 7: { numero: 14, texto: '00014' }, 8: { numero: 13, texto: '00013' } })
    const world = { baseFiles: BASE, prs: [pr(70, 7, ['db/migrations/00014_cuotas.sql', 'src/a.mjs']), pr(71, 8, ['db/migrations/00013_pagos.sql'])] }
    const h = harness(world, CONFIG)
    assert.equal(await estado(h, ['70', '71'], { json: true }), 1)
    const [first, second] = JSON.parse(h.out[0])
    assert.deepEqual(first.falta, ['migración db/migrations/00014_cuotas.sql (14): esperá el merge de #71 (migración 13 reservada antes)'])
    assert.equal(first.ok, false)
    assert.deepEqual(second.falta, [])
    assert.equal(second.ok, true)
    assert.equal(h.calls.filter(call => call === 'gh pr list --state open --json number,headRefName,body,files --limit 100').length, 1)
    assert.deepEqual(h.err, [])

    const human = harness(world, CONFIG)
    assert.equal(await estado(human, ['70']), 1)
    assert.deepEqual(human.out, ['#70 #7 codex head=abc1234 ci=green review=agy@abc1234 riesgo=no falta=migración db/migrations/00014_cuotas.sql (14): esperá el merge de #71 (migración 13 reservada antes)'])
  })

  test('S2: an open reservation of another issue with a lower number blocks even before that issue has a PR', async () => {
    reserved({ 7: { numero: 14, texto: '00014' }, 9: { numero: 13, texto: '00013' } })
    const h = harness({ baseFiles: BASE, prs: [pr(70, 7, ['db/migrations/00014_cuotas.sql'])] }, CONFIG)
    assert.equal(await estado(h, ['70'], { json: true }), 1)
    assert.deepEqual(one(h).falta, ['migración db/migrations/00014_cuotas.sql (14): esperá el merge de #9 (migración 13 reservada antes)'])
  })

  test('S2 negative: a reservation of a closed issue is released from the registry and does not block', async () => {
    reserved({ 7: { numero: 14, texto: '00014' }, 9: { numero: 13, texto: '00013' } })
    const h = harness({ baseFiles: BASE, issueStates: { 9: 'CLOSED' }, prs: [pr(70, 7, ['db/migrations/00014_cuotas.sql'])] }, CONFIG)
    assert.equal(await estado(h, ['70'], { json: true }), 0)
    assert.deepEqual(one(h).falta, [])
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(registry(), 'utf8')).reservas), ['7'])
  })

  test('S2 negative: its own reservation, a higher one and a PR adding no migration never block; the out-of-order check stays', async () => {
    reserved({ 7: { numero: 2, texto: '00002' }, 8: { numero: 15, texto: '00015' } })
    const h = harness({ baseFiles: BASE, prs: [pr(70, 7, ['db/migrations/00014_cuotas.sql']), pr(71, 8, ['src/b.mjs'])] }, CONFIG)
    assert.equal(await estado(h, ['70'], { json: true }), 0)
    assert.deepEqual(one(h).falta, [])

    reserved({})
    const late = harness({ baseFiles: BASE, prs: [pr(70, 7, ['db/migrations/00012_cuotas.sql']), pr(71, 8, ['src/b.mjs'])] }, CONFIG)
    assert.equal(await estado(late, ['70']), 1)
    assert.deepEqual(late.out, [
      '#70 #7 codex head=abc1234 ci=green review=agy@abc1234 riesgo=no falta=migración db/migrations/00012_cuotas.sql (12) no es mayor que 12 en main',
      'Comentario para publicar en el PR #70 (gh pr comment 70 --body-file <archivo>), para rebotarlo con orca-stack rebote 70:',
      `Revisor: main (migraciones)\nCommit: ${HEAD}\n\n## BLOQUEA\n1. migración db/migrations/00012_cuotas.sql (12) no es mayor que 12 en main: renumerala a 00013 (renombrá el archivo y lo que lo nombre) para que corra después de las de main.\n\n## SUGERENCIAS\nnada`,
    ])
  })

  test('S2 negative: without migraciones there is no reservation lookup and no new falta', async () => {
    reserved({ 9: { numero: 1, texto: '00001' } })
    const h = harness({ baseFiles: BASE, prs: [pr(70, 7, ['db/migrations/00014_cuotas.sql']), pr(71, 8, ['db/migrations/00013_pagos.sql'])] })
    assert.equal(await estado(h, ['70'], { json: true }), 0)
    assert.deepEqual(one(h).falta, [])
    assert.ok(!h.calls.some(call => call.startsWith('gh pr list') || call.startsWith('gh issue') || call.startsWith('git ls-tree')), h.calls.join('\n'))
  })

  test('S2: open PRs that cannot be listed, or an unreadable registry, are named instead of passing', async () => {
    reserved({})
    const down = harness({ baseFiles: BASE, openDown: 'gh: HTTP 502', prs: [pr(70, 7, ['db/migrations/00014_cuotas.sql'])] }, CONFIG)
    assert.equal(await estado(down, ['70'], { json: true }), 1)
    assert.deepEqual(one(down).falta, ['no pude listar los PRs abiertos para ordenar las migraciones: gh: HTTP 502'])

    write(registry(), 'not json')
    const broken = harness({ baseFiles: BASE, prs: [pr(70, 7, ['db/migrations/00014_cuotas.sql'])] }, CONFIG)
    assert.equal(await estado(broken, ['70'], { json: true }), 1)
    assert.deepEqual(one(broken).falta, [`no pude leer el registro de migraciones ${registry()}`])
    assert.equal(readFileSync(registry(), 'utf8'), 'not json')
  })
})

describe('#430 estado: worktree card', () => {
  before(() => {
    root = tempDir('estado-card-root')
    home = tempDir('estado-card-home')
  })
  after(() => {
    cleanup(root)
    cleanup(home)
  })
  const LINK = 'orca worktree set --worktree path:/wt/orca-stack-7 --pr 70 --workspace-status in-review --json'
  const ATTESTATION = JSON.stringify({ pr: 70, head: HEAD, ok: true, falta: [], merge: MERGE })

  test('#430 S2: estado links an open PR to the worktree on its head branch and sets in-review; a second run sends no worktree set', async () => {
    const world = { prs: [prData(70, { reviews: [review('agy', HEAD)] })], worktrees: [{ path: '/wt/orca-stack-7', branch: 'Gagaismo/orca-stack-7' }] }
    const h = harness(world)
    assert.equal(await estado(h, ['70'], { json: true }), 0)
    assert.deepEqual(h.out, [ATTESTATION])
    assert.deepEqual(h.err, [])
    assert.deepEqual(cards(h), [LINK])

    const again = harness(world)
    assert.equal(await estado(again, ['70'], { json: true }), 0)
    assert.deepEqual(again.out, [ATTESTATION])
    assert.deepEqual(cards(again), [])
  })

  test('#430 S2 negative: estado without a PR, with a PR whose branch has no worktree here, or with a merged PR sends no --pr', async () => {
    const none = harness({ prs: [], worktrees: [{ path: '/wt/orca-stack-7', branch: 'Gagaismo/orca-stack-7' }] })
    assert.equal(await estado(none, [], { json: true }), 0)
    assert.deepEqual(none.out, ['[]'])
    assert.deepEqual(cards(none), [])

    const elsewhere = harness({ prs: [prData(70, { reviews: [review('agy', HEAD)], headRefName: 'Gagaismo/other' })], worktrees: [{ path: '/wt/orca-stack-7', branch: 'Gagaismo/orca-stack-7' }] })
    assert.equal(await estado(elsewhere, ['70'], { json: true }), 0)
    assert.deepEqual(cards(elsewhere), [])
    assert.deepEqual(elsewhere.err, [])

    const merged = harness({ prs: [prData(70, { reviews: [review('agy', HEAD)], state: 'MERGED' })], worktrees: [{ path: '/wt/orca-stack-7', branch: 'Gagaismo/orca-stack-7' }] })
    assert.equal(await estado(merged, ['70'], { json: true }), 1)
    assert.deepEqual(cards(merged), [])
  })

  test('#430 S4: when orca worktree set fails in estado, one warning line goes to stderr and the stdout attestation and exit code stay the same', async () => {
    const world = {
      prs: [prData(70, { reviews: [review('agy', HEAD)] })],
      worktrees: [{ path: '/wt/orca-stack-7', branch: 'Gagaismo/orca-stack-7' }],
      cardDown: { status: 1, stdout: JSON.stringify({ ok: false, error: { message: 'worktree not found' } }), stderr: '' },
    }
    const h = harness(world)
    assert.equal(await estado(h, ['70'], { json: true }), 0)
    assert.deepEqual(h.out, [ATTESTATION])
    assert.deepEqual(cards(h), [LINK])
    assert.deepEqual(h.err, ['⚠ No pude actualizar la tarjeta de path:/wt/orca-stack-7 en Orca (orca worktree set): worktree not found. Sigo.'])

    const human = harness(world)
    assert.equal(await estado(human, ['70']), 0)
    assert.deepEqual(human.out, ['#70 #7 codex head=abc1234 ci=green review=agy@abc1234 riesgo=no falta='])
    assert.equal(human.err.length, 1)
  })
})

describe('orca-stack estado: failed tests from finished CI jobs (#508)', () => {
  before(() => {
    root = tempDir('estado-508-root')
    home = tempDir('estado-508-home')
  })
  after(() => {
    cleanup(root)
    cleanup(home)
  })

  const jobRun = (name, jobId, conclusion, status = 'COMPLETED', { repo = 'Gagaismo/orca-stack', runId = '45913417799' } = {}) => ({
    ...run(name, conclusion, status),
    detailsUrl: `https://github.com/${repo}/actions/runs/${runId}/job/${jobId}`,
  })
  const ts = line => `2026-11-26T23:56:42.2430019Z ${line}`

  test('issue 508 Rule 1: estado <n> lists failed test names under a finished failing job while another job is still pending', async () => {
    const log = [
      ts('...................'),
      ts(''),
      ts('Failed tests:'),
      ts(''),
      ts('\x1b[31m✖ issue 283 Rule 4: this repo config uses only supported agents (4.0698ms)\x1b[39m'),
      ts('  AssertionError [ERR_ASSERTION]: ✖ nested failure symbol inside assertion message'),
      ts('      at TestContext.<anonymous> (file:///D:/a/orca-stack/orca-stack/test/global.test.mjs:37:12)'),
      ts('✖ global (45298.2624ms)'),
      ts("  '1 subtest failed'"),
      ts('Detalle de cada test en npm-test.log'),
      ts('##[error]Process completed with exit code 1.'),
    ].join('\n')
    const world = {
      prs: [
        {
          ...prData(512, {
            checks: [jobRun('test', '140226870178', 'FAILURE'), jobRun('formal', '140226870199', '', 'IN_PROGRESS')],
            reviews: [review('agy', HEAD)],
          }),
          url: 'https://github.com/Gagaismo/orca-stack/pull/512',
        },
      ],
      jobLogs: { 140226870178: log },
    }
    const h = harness(world)
    assert.equal(await estado(h, ['512']), 1)
    assert.deepEqual(h.out, [
      '#512 #7 codex head=abc1234 ci=red review=agy@abc1234 riesgo=no falta=(c) CI roja: test=FAILURE',
      '  test:',
      '    - issue 283 Rule 4: this repo config uses only supported agents',
    ])
  })

  test('issue 508 Rule 2: reads only the job log endpoint, never prints raw log lines, and caps at 10 with remaining count', async () => {
    const twelve = Array.from({ length: 12 }, (_, i) => [
      ts(`✖ failed test number ${i + 1} (${i + 1}.5ms)`),
      ts(`  Error: secret raw stack line ${i + 1}`),
    ]).flat()
    const twelveLog = [ts('RAW PREAMBLE LINE'), ts('Failed tests:'), ...twelve, ts('Detalle de cada test en npm-test.log')].join('\n')
    const world = {
      prs: [
        prData(513, {
          checks: [jobRun('test', '140226870231', 'FAILURE')],
          reviews: [review('agy', HEAD)],
        }),
      ],
      jobLogs: { 140226870231: twelveLog },
    }
    const h = harness(world)
    assert.equal(await estado(h, ['513']), 1)
    assert.deepEqual(world.jobLogCalls, ['api --allow-escape-sequences repos/Gagaismo/orca-stack/actions/jobs/140226870231/logs'])
    assert.ok(!h.calls.some(call => /\/actions\/runs\/.*\/logs/.test(call)), h.calls.join('\n'))
    assert.deepEqual(h.out, [
      '#513 #7 codex head=abc1234 ci=red review=agy@abc1234 riesgo=no falta=(c) CI roja: test=FAILURE',
      '  test:',
      ...Array.from({ length: 10 }, (_, i) => `    - failed test number ${i + 1}`),
      '    … y 2 más',
    ])
    assert.ok(!h.out.some(line => line.includes('RAW PREAMBLE') || line.includes('secret raw stack')), h.out.join('\n'))

    const tenLog = [
      ts('Failed tests:'),
      ...Array.from({ length: 10 }, (_, i) => ts(`✖ exact ten test ${i + 1} (1ms)`)),
      ts('Detalle de cada test en npm-test.log'),
    ].join('\n')
    const olderGhWorld = {
      prs: world.prs,
      jobLogs: {
        140226870231: args => (args.includes('--allow-escape-sequences') ? fail('unknown flag: --allow-escape-sequences') : okRes(tenLog)),
      },
    }
    const olderGh = harness(olderGhWorld)
    assert.equal(await estado(olderGh, ['513']), 1)
    assert.deepEqual(olderGhWorld.jobLogCalls, [
      'api --allow-escape-sequences repos/Gagaismo/orca-stack/actions/jobs/140226870231/logs',
      'api repos/Gagaismo/orca-stack/actions/jobs/140226870231/logs',
    ])
    assert.equal(olderGh.out.filter(line => line.startsWith('    - ')).length, 10)
    assert.ok(!olderGh.out.some(line => line.includes('… y ')), olderGh.out.join('\n'))
  })

  test('issue 508 Rule 3: estado <n> --json includes checks with failedTests, failedTestsMore and log read errors only when applicable', async () => {
    const twelve = Array.from({ length: 12 }, (_, i) => ts(`✖ failed test ${i + 1} (${i + 1}ms)`))
    const twelveLog = [ts('Failed tests:'), ...twelve, ts('Detalle de cada test en npm-test.log')].join('\n')
    const lintLog = [ts('lint failed without summary')].join('\n')
    const world = {
      prs: [
        prData(520, {
          checks: [
            jobRun('test-twelve', '140226870211', 'FAILURE'),
            jobRun('lint', '140226870154', 'FAILURE'),
            jobRun('test-unreadable', '999888777', 'FAILURE'),
            jobRun('formal', '140226870199', '', 'IN_PROGRESS'),
          ],
          reviews: [review('agy', HEAD)],
        }),
      ],
      jobLogs: {
        140226870211: twelveLog,
        140226870154: lintLog,
      },
    }
    const h = harness(world)
    assert.equal(await estado(h, ['520'], { json: true }), 1)
    assert.deepEqual(one(h), {
      pr: 520,
      head: HEAD,
      ok: false,
      falta: ['(c) CI roja: test-twelve=FAILURE, lint=FAILURE, test-unreadable=FAILURE'],
      merge: MERGE,
      checks: [
        {
          name: 'test-twelve',
          failedTests: Array.from({ length: 10 }, (_, i) => `failed test ${i + 1}`),
          failedTestsMore: 2,
        },
        {
          name: 'test-unreadable',
          error: 'no se pudo leer el log del job 999888777',
        },
      ],
    })

    const noSummaryWorld = {
      prs: [prData(521, { checks: [jobRun('lint', '140226870154', 'FAILURE')], reviews: [review('agy', HEAD)] })],
      jobLogs: { 140226870154: lintLog },
    }
    const noSummary = harness(noSummaryWorld)
    assert.equal(await estado(noSummary, ['521'], { json: true }), 1)
    assert.deepEqual(one(noSummary), {
      pr: 521,
      head: HEAD,
      ok: false,
      falta: ['(c) CI roja: lint=FAILURE'],
      merge: MERGE,
    })
  })

  test('issue 508 Rule 4: a failed job without Failed tests prints no empty list and no error', async () => {
    const lintLog = [
      ts('Running orca-stack lint...'),
      ts('comment-excuse src/a.mjs:foo() (Excuse) — borralo'),
      ts('##[error]Process completed with exit code 1.'),
    ].join('\n')
    const world = {
      prs: [prData(514, { checks: [jobRun('lint', '140226870154', 'FAILURE')], reviews: [review('agy', HEAD)] })],
      jobLogs: { 140226870154: lintLog },
    }
    const h = harness(world)
    assert.equal(await estado(h, ['514']), 1)
    assert.deepEqual(h.out, ['#514 #7 codex head=abc1234 ci=red review=agy@abc1234 riesgo=no falta=(c) CI roja: lint=FAILURE'])
    assert.deepEqual(h.err, [])
  })

  test('issue 508 Rule 5: an unreadable job log prints the fallback notice under the check and keeps the exit code', async () => {
    const world = {
      prs: [prData(515, { checks: [jobRun('test', '999888777', 'FAILURE')], reviews: [review('agy', HEAD)] })],
      jobLogs: {},
    }
    const h = harness(world)
    assert.equal(await estado(h, ['515']), 1)
    assert.deepEqual(h.out, [
      '#515 #7 codex head=abc1234 ci=red review=agy@abc1234 riesgo=no falta=(c) CI roja: test=FAILURE',
      '  test:',
      '    (no se pudo leer el log del job 999888777)',
    ])
  })

  test('issue 508 Rule 6: estado without PR numbers does not read job logs', async () => {
    const world = {
      prs: [prData(516, { checks: [jobRun('test', '140226870178', 'FAILURE')], reviews: [review('agy', HEAD)] })],
      jobLogs: { 140226870178: ts('Failed tests:\n') + ts('✖ should not be read (1ms)') },
    }
    const h = harness(world)
    assert.equal(await estado(h, []), 1)
    assert.equal(world.jobLogCalls, undefined)
    assert.deepEqual(h.out, ['#516 #7 codex head=abc1234 ci=red review=agy@abc1234 riesgo=no falta=(c) CI roja: test=FAILURE'])

    const hJson = harness(world)
    assert.equal(await estado(hJson, [], { json: true }), 1)
    assert.equal(world.jobLogCalls, undefined)
  })

  test('issue 508 Preserve: estadoCommand keeps green, pending and non-Actions red PR output and exit codes intact', async () => {
    const world = {
      prs: [
        prData(517, { checks: [jobRun('test', '140226870178', 'SUCCESS')], reviews: [review('agy', HEAD)] }),
        prData(518, { checks: [jobRun('test', '140226870179', '', 'IN_PROGRESS')], reviews: [review('agy', HEAD)] }),
        prData(519, { checks: [run('external-ci', 'FAILURE')], reviews: [review('agy', HEAD)] }),
      ],
    }
    const hGreen = harness(world)
    assert.equal(await estado(hGreen, ['517']), 0)
    assert.deepEqual(hGreen.out, ['#517 #7 codex head=abc1234 ci=green review=agy@abc1234 riesgo=no falta='])
    assert.equal(world.jobLogCalls, undefined)

    const hPending = harness(world)
    assert.equal(await estado(hPending, ['518']), 1)
    assert.deepEqual(hPending.out, ['#518 #7 codex head=abc1234 ci=pending review=agy@abc1234 riesgo=no falta=(c) CI pendiente: test'])
    assert.equal(world.jobLogCalls, undefined)

    const hExternal = harness(world)
    assert.equal(await estado(hExternal, ['519']), 1)
    assert.deepEqual(hExternal.out, ['#519 #7 codex head=abc1234 ci=red review=agy@abc1234 riesgo=no falta=(c) CI roja: external-ci=FAILURE'])
    assert.equal(world.jobLogCalls, undefined)
  })

  test('issue 508 Rule 7: estado --help and docs/manual.md document the failed tests list', async () => {
    const res = spawnSync(process.execPath, [path.join(process.cwd(), 'bin', 'orca-stack.mjs'), 'estado', '--help'], { encoding: 'utf8' })
    assert.equal(res.status, 0, res.stderr)
    const help = res.stdout
    assert.match(help, /Failed tests:/)
    assert.match(help, /failedTests/)
    assert.match(help, /10/)
    assert.match(help, /no se pudo leer el log del job/)

    const manual = readFileSync(path.join(process.cwd(), 'docs', 'manual.md'), 'utf8')
    const estadoSection = manual.slice(manual.indexOf('#### `estado`'), manual.indexOf('#### `limpiar`'))
    assert.match(estadoSection, /Failed tests:/)
    assert.match(estadoSection, /failedTests/)
    assert.match(estadoSection, /10/)
    assert.match(estadoSection, /no se pudo leer el log del job/)
  })
})

describe('orca-stack estado: web-flow update-branch exception (#520)', () => {
  before(() => {
    root = tempDir('estado-520-root')
    home = tempDir('estado-520-home')
  })
  after(() => {
    cleanup(root)
    cleanup(home)
  })

  const HEAD_520 = `952f1e1${'a'.repeat(33)}`
  const REVIEWED_520 = `42b57d3${'b'.repeat(33)}`
  const BASE_520 = `1112223${'c'.repeat(33)}`
  const MID_520 = `7778889${'d'.repeat(33)}`
  const ghCommit = ({ committer = 'web-flow', verified = true, parents = [REVIEWED_520, BASE_520] } = {}) =>
    json({
      sha: HEAD_520,
      committer: committer === null ? null : { login: committer },
      commit: { verification: { verified } },
      parents: parents.map(sha => ({ sha })),
    })
  const pr16 = (opts = {}) => ({
    ...prData(16, { head: HEAD_520, ...opts }),
    url: 'https://github.com/Gagaismo/orca-stack/pull/16',
  })

  test('issue 520 Rule 1: verified web-flow merge whose first parent matches review, Verificado por main or Decidido por main passes (b) in text and --json', async () => {
    const world = {
      prs: [pr16({ reviews: [review('agy', REVIEWED_520)] })],
      commits: { [HEAD_520]: ghCommit() },
    }
    const hJson = harness(world)
    assert.equal(await estado(hJson, ['16'], { json: true }), 0)
    assert.deepEqual(one(hJson), { pr: 16, head: HEAD_520, ok: true, falta: [], merge: MERGE })
    assert.deepEqual(world.commitCalls, [`api repos/Gagaismo/orca-stack/commits/${HEAD_520}`])

    const hText = harness({ prs: world.prs, commits: world.commits })
    assert.equal(await estado(hText, ['16']), 0)
    assert.deepEqual(hText.out, ['#16 #7 codex head=952f1e1 ci=green review=agy@42b57d3 riesgo=no falta='])
    assert.ok(!hText.out[0].includes('el review de agy nombra el commit 42b57d3, no el head 952f1e1'))

    for (const marker of [`Verificado por main: hallazgos 1 corregidos en ${REVIEWED_520}`, 'Decidido por main: hallazgo 1 — falso positivo']) {
      const mWorld = {
        prs: [
          pr16({
            reviews: [review('agy', REVIEWED_520, { verdict: '1. Falta test', at: T(1) })],
            comments: [comment(`${BOM}${marker}\nCommit: ${REVIEWED_520}`, T(9))],
          }),
        ],
        commits: { [HEAD_520]: ghCommit() },
      }
      const mJson = harness(mWorld)
      assert.equal(await estado(mJson, ['16'], { json: true }), 0, marker)
      assert.deepEqual(one(mJson), { pr: 16, head: HEAD_520, ok: true, falta: [], merge: MERGE })

      const mText = harness({ prs: mWorld.prs, commits: mWorld.commits })
      assert.equal(await estado(mText, ['16']), 0, marker)
      assert.deepEqual(mText.out, ['#16 #7 codex head=952f1e1 ci=green review=agy@42b57d3:bloquea,main@42b57d3 riesgo=no falta='])
    }
  })

  test('issue 520 Rule 2: manually pushed head or null committer with first parent reviewed still fails (b) with the current message', async () => {
    for (const committer of ['Gagaismo', null]) {
      const world = {
        prs: [pr16({ reviews: [review('agy', REVIEWED_520)] })],
        commits: { [HEAD_520]: ghCommit({ committer }) },
      }
      const hJson = harness(world)
      assert.equal(await estado(hJson, ['16'], { json: true }), 1, String(committer))
      assert.deepEqual(one(hJson), {
        pr: 16,
        head: HEAD_520,
        ok: false,
        falta: ['(b) el review de agy nombra el commit 42b57d3, no el head 952f1e1'],
        merge: MERGE,
      })

      const hText = harness({ prs: world.prs, commits: world.commits })
      assert.equal(await estado(hText, ['16']), 1, String(committer))
      assert.deepEqual(hText.out, ['#16 #7 codex head=952f1e1 ci=green review=stale riesgo=no falta=(b) el review de agy nombra el commit 42b57d3, no el head 952f1e1'])
    }
  })

  test('issue 520 Rule 3: verified web-flow commit where reviewed commit is the second parent or single parent fails (b)', async () => {
    for (const parents of [[BASE_520, REVIEWED_520], [REVIEWED_520]]) {
      const world = {
        prs: [pr16({ reviews: [review('agy', REVIEWED_520)] })],
        commits: { [HEAD_520]: ghCommit({ parents }) },
      }
      const hJson = harness(world)
      assert.equal(await estado(hJson, ['16'], { json: true }), 1, parents.join(','))
      assert.deepEqual(one(hJson).falta, ['(b) el review de agy nombra el commit 42b57d3, no el head 952f1e1'])

      const hText = harness({ prs: world.prs, commits: world.commits })
      assert.equal(await estado(hText, ['16']), 1, parents.join(','))
      assert.deepEqual(hText.out, ['#16 #7 codex head=952f1e1 ci=green review=stale riesgo=no falta=(b) el review de agy nombra el commit 42b57d3, no el head 952f1e1'])
    }
  })

  test('issue 520 Rule 4: web-flow merge with verified false fails (b)', async () => {
    const world = {
      prs: [pr16({ reviews: [review('agy', REVIEWED_520)] })],
      commits: { [HEAD_520]: ghCommit({ verified: false }) },
    }
    const hJson = harness(world)
    assert.equal(await estado(hJson, ['16'], { json: true }), 1)
    assert.deepEqual(one(hJson).falta, ['(b) el review de agy nombra el commit 42b57d3, no el head 952f1e1'])

    const hText = harness({ prs: world.prs, commits: world.commits })
    assert.equal(await estado(hText, ['16']), 1)
    assert.deepEqual(hText.out, ['#16 #7 codex head=952f1e1 ci=green review=stale riesgo=no falta=(b) el review de agy nombra el commit 42b57d3, no el head 952f1e1'])
  })

  test('issue 520 Rule 5: Sin review and RDD reviews never use the web-flow exception and must name headRefOid', async () => {
    const config = { agentes: { usa: ['agy', 'codex', 'pi'], pi: { review: 'rdd' } } }
    const piBody = 'Implementador: pi\n\nCloses #7\n\n## Evidencia\n| Regla | Test |'

    const sinWorld = {
      prs: [pr16({ body: piBody, comments: [comment(`Sin review: doc\nCommit: ${REVIEWED_520}`)] })],
      commits: { [HEAD_520]: ghCommit() },
    }
    const sinJson = harness(sinWorld, config)
    assert.equal(await estado(sinJson, ['16'], { json: true }), 1)
    assert.deepEqual(one(sinJson).falta, ['(b) el Sin review: nombra el commit 42b57d3, no el head 952f1e1'])
    assert.equal(sinWorld.commitCalls, undefined)

    const sinText = harness({ prs: sinWorld.prs, commits: sinWorld.commits }, config)
    assert.equal(await estado(sinText, ['16']), 1)
    assert.deepEqual(sinText.out, ['#16 #7 pi head=952f1e1 ci=green review=stale riesgo=no falta=(b) el Sin review: nombra el commit 42b57d3, no el head 952f1e1'])

    for (const reqSha of [REVIEWED_520.slice(0, 7), HEAD_520.slice(0, 7)]) {
      const rddWorld = {
        prs: [
          pr16({
            body: piBody,
            comments: [comment(`RDD: ${reqSha} (risk)`, T(4))],
            reviews: [{ body: `Revisor: pi (RDD: risk)\nCommit: ${REVIEWED_520}\n\n## BLOQUEA\nnada`, submittedAt: T(6) }],
          }),
        ],
        commits: { [HEAD_520]: ghCommit() },
      }
      const rddJson = harness(rddWorld, config)
      assert.equal(await estado(rddJson, ['16'], { json: true }), 1, reqSha)
      assert.deepEqual(one(rddJson).falta, ['(a) falta un review sin bloqueos sobre 952f1e1 de alguien que no sea pi (o un review RDD pedido con RDD:, o un Sin review:)'])
      assert.equal(rddWorld.commitCalls, undefined)

      const rddText = harness({ prs: rddWorld.prs, commits: rddWorld.commits }, config)
      assert.equal(await estado(rddText, ['16']), 1, reqSha)
      const expectedReview = reqSha === HEAD_520.slice(0, 7) ? 'rdd-pedido(risk)@952f1e1' : 'missing'
      assert.deepEqual(rddText.out, [`#16 #7 pi head=952f1e1 ci=green review=${expectedReview} riesgo=no falta=(a) falta un review sin bloqueos sobre 952f1e1 de alguien que no sea pi (o un review RDD pedido con RDD:, o un Sin review:)`])
    }
  })

  test('issue 520 Rule 6: PR touching a riesgo glob does not apply the web-flow exception', async () => {
    const config = { riesgo: ['src/auth/**'] }
    const world = {
      prs: [pr16({ files: ['src/auth/login.mjs'], reviews: [review('agy', REVIEWED_520), review('pi', REVIEWED_520)] })],
      commits: { [HEAD_520]: ghCommit() },
    }
    const expectedFalta = [
      '(b) el review de agy nombra el commit 42b57d3, no el head 952f1e1',
      '(b) el review de pi nombra el commit 42b57d3, no el head 952f1e1',
      '(d) PR #16 toca una ruta de riesgo (src/auth/login.mjs): falta un review de pi sobre el commit 952f1e1. Corré `orca-stack revisar 16 pi` y mergeá cuando el review esté limpio.',
    ]
    const hJson = harness(world, config)
    assert.equal(await estado(hJson, ['16'], { json: true }), 1)
    assert.deepEqual(one(hJson).falta, expectedFalta)
    assert.equal(world.commitCalls, undefined)

    const hText = harness({ prs: world.prs, commits: world.commits }, config)
    assert.equal(await estado(hText, ['16']), 1)
    assert.deepEqual(hText.out, [`#16 #7 codex head=952f1e1 ci=green review=stale riesgo=yes falta=${expectedFalta.join('; ')}`])
  })

  test('issue 520 Rule 7: failed, timed out or unreadable gh api commit lookup rejects the exception, reports origin check failure in falta, and is never called on the normal path', async () => {
    const cases = [
      ['failure', fail('gh: HTTP 502'), '(b) no se pudo verificar el origen de 952f1e1: gh: HTTP 502'],
      ['timeout', { status: null, stdout: '', stderr: '', timedOut: true }, '(b) no se pudo verificar el origen de 952f1e1: timeout'],
      ['html', '<html>502</html>', '(b) no se pudo verificar el origen de 952f1e1: respuesta ilegible de gh api'],
      ['unexpected json', json({ message: 'unexpected' }), '(b) no se pudo verificar el origen de 952f1e1: respuesta ilegible de gh api'],
    ]
    for (const [label, commitRes, originMsg] of cases) {
      const world = {
        prs: [pr16({ reviews: [review('agy', REVIEWED_520)] })],
        commits: { [HEAD_520]: commitRes },
      }
      const expectedFalta = ['(b) el review de agy nombra el commit 42b57d3, no el head 952f1e1', originMsg]
      const hJson = harness(world)
      assert.equal(await estado(hJson, ['16'], { json: true }), 1, label)
      assert.deepEqual(one(hJson).falta, expectedFalta, label)

      const hText = harness({ prs: world.prs, commits: world.commits })
      assert.equal(await estado(hText, ['16']), 1, label)
      assert.deepEqual(hText.out, [`#16 #7 codex head=952f1e1 ci=green review=stale riesgo=no falta=${expectedFalta.join('; ')}`], label)
    }

    const normalWorld = { prs: [pr16({ reviews: [review('agy', HEAD_520)] })] }
    const normal = harness(normalWorld)
    assert.equal(await estado(normal, ['16'], { json: true }), 0)
    assert.deepEqual(one(normal), { pr: 16, head: HEAD_520, ok: true, falta: [], merge: MERGE })
    assert.equal(normalWorld.commitCalls, undefined)
  })

  test('issue 520 Rule 8: two consecutive web-flow update-branch merges do not chain across two levels', async () => {
    const world = {
      prs: [pr16({ reviews: [review('agy', REVIEWED_520)] })],
      commits: {
        [HEAD_520]: ghCommit({ parents: [MID_520, BASE_520] }),
        [MID_520]: json({ sha: MID_520, committer: { login: 'web-flow' }, commit: { verification: { verified: true } }, parents: [{ sha: REVIEWED_520 }, { sha: BASE_520 }] }),
      },
    }
    const hJson = harness(world)
    assert.equal(await estado(hJson, ['16'], { json: true }), 1)
    assert.deepEqual(one(hJson).falta, ['(b) el review de agy nombra el commit 42b57d3, no el head 952f1e1'])
    assert.deepEqual(world.commitCalls, [`api repos/Gagaismo/orca-stack/commits/${HEAD_520}`])

    const hText = harness({ prs: world.prs, commits: world.commits })
    assert.equal(await estado(hText, ['16']), 1)
    assert.deepEqual(hText.out, ['#16 #7 codex head=952f1e1 ci=green review=stale riesgo=no falta=(b) el review de agy nombra el commit 42b57d3, no el head 952f1e1'])
  })

  test('issue 520 Docs: estado --help, docs/manual.md and README.md document the web-flow exception on check (b)', () => {
    const res = spawnSync(process.execPath, [path.join(process.cwd(), 'bin', 'orca-stack.mjs'), 'estado', '--help'], { encoding: 'utf8' })
    assert.equal(res.status, 0, res.stderr)
    const manual = readFileSync(path.join(process.cwd(), 'docs', 'manual.md'), 'utf8')
    const manualSection = manual.slice(manual.indexOf('#### `estado`'), manual.indexOf('#### `limpiar`'))
    const readme = readFileSync(path.join(process.cwd(), 'README.md'), 'utf8')
    const readmeLine = readme.split(/\r?\n/).find(line => line.startsWith('- `estado [<pr>...]`')) ?? ''

    for (const [label, text] of [['estado --help', res.stdout], ['docs/manual.md', manualSection], ['README.md', readmeLine]]) {
      assert.match(text, /web-flow/, label)
      assert.match(text, /update-branch/, label)
      assert.match(text, /riesgo/, label)
      assert.match(text, /Sin review:/, label)
      assert.match(text, /RDD/, label)
    }
  })

  test('issue 520 Preserve: estadoCommand and CLI main keep normal head-matching review, waived reviewParaMerge and help behavior', async () => {
    const directWorld = { prs: [pr16({ reviews: [review('agy', HEAD_520)] })] }
    const cliEnv = harness(directWorld)
    assert.equal(await main(['estado', '16', '--json'], cliEnv.io), 0)
    assert.deepEqual(one(cliEnv), { pr: 16, head: HEAD_520, ok: true, falta: [], merge: MERGE })
    assert.equal(directWorld.commitCalls, undefined)

    const textEnv = harness({ prs: directWorld.prs })
    assert.equal(await estado(textEnv, ['16']), 0)
    assert.deepEqual(textEnv.out, ['#16 #7 codex head=952f1e1 ci=green review=agy@952f1e1 riesgo=no falta='])

    const waivedWorld = {
      prs: [pr16({ body: 'Implementador: codex\n\n## Evidencia\n| R | T |\n|---|---|\n| 1 | `x` |' })],
      baseConfig: JSON.stringify({ ramaBase: 'main', reviewParaMerge: false }),
    }
    const waivedEnv = harness(waivedWorld)
    assert.equal(await estado(waivedEnv, ['16'], { json: true }), 0)
    assert.deepEqual(one(waivedEnv), { pr: 16, head: HEAD_520, ok: true, falta: [], merge: MERGE })
    assert.equal(waivedWorld.commitCalls, undefined)
  })
})
