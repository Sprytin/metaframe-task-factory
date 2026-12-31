/**
 * Template agents, skills and steps a new org starts with: every step of the cycle, each in a few plain words.
 *
 * Writing here: plain lines, one step a line, no markup, only what the model does not know by itself. Every line is
 * paid for on every run, so a line stays only while a run without it goes worse. Nothing said in src/cycle.ts (reply
 * format, size of the work, where the task goes next) is said again here. After changing a text, add the old one's
 * hash to server/template-update.ts so the orgs that still have it get the new one.
 *   https://claude.dev/blog/unhobbling-agent-harnesses/ (2026-12-08): goal and completion criteria instead of scripted
 *     steps; verification rituals cost +23%, a reviewer after each stage +89%, boosters +11%, none with a gain
 *   https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/ (2026-11-16): walk the change end to end, one reviewer
 *   https://claude.dev/blog/the-new-rules-of-context-engineering-for-claude-5-generation-models/ (2026-07-24): say a thing once
 *   https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices : what Claude does not already know
 *
 * Five agents, each with its reason in `why`. dev (lifetime 'task') leads a task in one engine session; checker looks with
 * a fresh context, on Sonnet, and edits nothing by its prompt; releaser ships it on Sonnet from a short handoff; ops is routine on Haiku; pm runs the project from its chat.
 */
import { isNamed, tr } from './i18n.ts'
type Engine = 'claude-code' | 'codex' | 'opencode'
type Thinking = 'low' | 'medium' | 'high' | 'max'   // as in ./db: the server reads this file too and has no browser types

/** `lifetime`: static is one standing session (the PM chat resumes it); task is one session per task across its steps;
 * it is the default. `why` says in one line why the agent is separate. No `tools`: all the engine has; no limits: it works for
 * as long as the task needs. Both are a person's to set. */
export interface AgentTemplate { name: string; role: string; engine: Engine; model: string; thinking: Thinking; permissions: 'auto' | 'read-only'; skills: string[]; tools?: string[]; maxTurns?: number; budgetUsd?: number; timeoutMin?: number; systemPrompt: string; lifetime?: 'static' | 'task'; why: string }
export const templateTeam = (): AgentTemplate[] => [
  {"name":"pm","why":tr('templates.templates.runs_the_project_from_the'),"lifetime":"static","role":tr('templates.templates.project_manager_runs_the_project'),"model":"claude-sonnet-5-5","thinking":"medium","permissions":"read-only","skills":[],"tools":[],"engine":"claude-code","systemPrompt":tr('templates.templates.you_run_the_project_for')},
  {"name":"dev","why":tr('templates.templates.one_session_leads_the_task'),"lifetime":"task","role":tr('templates.templates.developer_leads_the_task_from'),"model":"claude-opus-5-6","thinking":"medium","permissions":"auto","skills":["implement","simplify"],"engine":"claude-code","systemPrompt":tr('templates.templates.you_are_a_developer_and')},
  {"name":"checker","why":tr('templates.templates.a_check_needs_a_fresh'),"role":tr('templates.templates.reviewer_looks_at_finished_work'),"model":"claude-sonnet-5-5","thinking":"medium","permissions":"auto","skills":["check"],"engine":"claude-code","systemPrompt":tr('templates.templates.you_check_someone_elses_work')},
  {"name":"releaser","why":tr('templates.templates.a_release_does_not_need'),"role":tr('templates.templates.release_engineer_ships_accepted_work'),"model":"claude-sonnet-5-5","thinking":"medium","permissions":"auto","skills":["ship"],"engine":"claude-code","systemPrompt":tr('templates.templates.you_bring_accepted_work_to')},
  {"name":"ops","why":tr('templates.templates.routine_with_a_clear_end'),"role":tr('templates.templates.on_duty_tidies_the_repository'),"model":"claude-haiku-5-5","thinking":"medium","permissions":"auto","skills":["gc"],"engine":"claude-code","systemPrompt":tr('templates.templates.you_do_the_routine_tidy')},
]

/** The project manager's agent, an ordinary one a person can edit; found by this name. */
export const PM_AGENT = 'pm'
export const templateSkills = (): Array<{ name: string; description: string; body: string }> => [
  {"name":"implement","description":tr('templates.templates.leads_a_task_from_a'),"body":tr('templates.templates.if_a_person_complains_about')},
  {"name":"check","description":tr('templates.templates.checks_finished_work_the_request'),"body":tr('templates.templates.read_the_task_the_discussion')},
  {"name":"ship","description":tr('templates.templates.ships_accepted_work_the_projects'),"body":tr('templates.templates.merge_the_fresh_main_branch')},
  {"name":"simplify","description":tr('templates.templates.simplifies_the_most_tangled_place'),"body":tr('templates.templates.see_which_files_were_changed')},
  {"name":"gc","description":tr('templates.templates.removes_dead_code_old_branches'),"body":tr('templates.templates.find_code_files_and_dependencies')},
  {"name":"classify","description":tr('templates.templates.chooses_which_agent_gets_the'),"body":tr('templates.templates.decide_who_will_do_this')},
]

/** What each step of the template cycles asks of its agent, and the skill it loads there. */
type StepTemplate = { id: string; step: string; agent: string; skill: string; subtitle: string; prompt: string; pinned?: boolean; fresh?: boolean }
export const templateSteps = (): Record<'development' | 'service', StepTemplate[]> => ({
  "development":[{"id":"inprogress","step":tr('templates.task_marks.in_progress'),"agent":"dev","skill":"implement","subtitle":tr('templates.templates.understand_fix_check'),"prompt":tr('templates.templates.if_the_task_changes_what')},
    {"id":"review","step":tr('templates.icons.code_review'),"agent":"checker","skill":"check","pinned":true,"subtitle":tr('templates.cycle_templates.a_fresh_look_at_the'),"prompt":tr('templates.templates.check_the_finished_work_if')},
    {"id":"test","step":tr('templates.new_project.testing'),"agent":"dev","skill":"","subtitle":tr('templates.templates.a_persons_scenario_if_nobody'),"prompt":tr('templates.templates.if_a_persons_scenario_has')},
    {"id":"release","step":tr('templates.promo.release'),"agent":"releaser","skill":"ship","pinned":true,"fresh":true,"subtitle":tr('templates.cycle_templates.merge_and_roll_out'),"prompt":tr('templates.templates.release_the_work_if_it')}],
  "service":[{"id":"gc","step":tr('templates.new_project.janitor'),"agent":"ops","skill":"gc","subtitle":tr('templates.templates.dead_code_old_branches_forgotten'),"prompt":tr('templates.templates.remove_what_is_not_needed')},
    {"id":"refactor","step":tr('templates.cycle_templates.refactoring'),"agent":"dev","skill":"simplify","subtitle":tr('templates.templates.the_most_tangled_place_of'),"prompt":tr('templates.templates.simplify_one_place_if_there')},
    {"id":"check","step":tr('templates.promo.review'),"agent":"checker","skill":"check","pinned":true,"subtitle":tr('templates.templates.nothing_is_broken'),"prompt":tr('templates.templates.the_behaviour_must_stay_the')},
    {"id":"release","step":tr('templates.promo.release'),"agent":"releaser","skill":"ship","pinned":true,"fresh":true,"subtitle":tr('templates.cycle_templates.merge_and_roll_out'),"prompt":tr('templates.templates.release_the_work_if_it_2')}]
})

/** A cycle that goes by a template's name, in whatever language it was made. */
export const isTemplateCycle = (name: unknown) => isNamed('templates.cycle_templates.development', name) || isNamed('templates.cycle_templates.service_cycle', name)

/** Where a cycle keeps what waits for a person: a step with no arrows (src/steps.ts `asksStep`). */
export const mineStep = () => ({ kind: 'human', title: tr('templates.templates.on_me'), subtitle: tr('templates.templates.questions_from_agents_and_what') }) as const
/** The step finished work goes to when a person should look at it; its agent decides (src/steps.ts `lookAfter`). */
export const lookStep = () => ({ kind: 'human', title: tr('templates.icons.take_a_look'), subtitle: tr('templates.templates.done_but_worth_a_look'), icon: 'eye' }) as const
/** The last step of a cycle an agent builds: a person accepts the work or says what is wrong (src/steps.ts `accepts`). */
export const acceptStep = () => ({ kind: 'human', title: tr('templates.templates.acceptance'), subtitle: tr('templates.templates.accept_or_say_what_is'), icon: 'eye' }) as const
/** The acceptance for a cycle that has these steps: a step's name is its own there, and a person's step in the middle may have taken it. */
export const acceptFor = (steps: Array<{ title?: unknown }>) => {
  const taken = new Set(steps.map(s => String(s.title).trim().toLowerCase()))
  const accept = acceptStep()
  return { ...accept, title: [accept.title, tr('templates.templates.acceptance_of_the_result'), tr('templates.templates.acceptance_of_the_outcome')].find(t => !taken.has(t.toLowerCase())) ?? accept.title }
}
