/**
 * What an agent can call and what that costs its context.
 * Every method's schema is sent to the model at the start of a session, so each one has a token price.
 */
/**
 * What each Claude Code built-in adds to a session's first-turn context, in tokens: the tool's schema and the system
 * prompt text that comes with it. Measured 2026-12-11 on Claude Code 2.1.341, haiku: `claude -p --tools <one>` minus
 * `--tools ""` (3,000 tokens), same flags as the runner.
 */
import { tr } from './i18n.ts'
export const TOOL_TOKENS: Record<string, number> = { Read: 1091, Edit: 727, Write: 615, Bash: 2081, Grep: 1656, Glob: 656, WebSearch: 953, WebFetch: 789, Task: 2657, NotebookEdit: 1011 }
export const TOOLS_MEASURED = tr('ui.mcp.measured_on_claude_code_2')
export const TOOL_ABOUT: Record<string, string> = {
  Read: tr('ui.mcp.read_files'), Edit: tr('ui.mcp.edit_files_in_place'), Write: tr('ui.mcp.create_and_overwrite_files'), Bash: tr('ui.mcp.commands_in_the_terminal'),
  Grep: tr('ui.mcp.search_in_contents'), Glob: tr('ui.mcp.find_files_by_pattern'), WebSearch: tr('ui.mcp.search_the_web'), WebFetch: tr('ui.mcp.fetch_a_page'),
  Task: tr('ui.mcp.start_a_subagent'), NotebookEdit: tr('ui.mcp.edit_jupyter_notebooks'),
}

/**
 * Our own server's methods in the words of the page; the agents read the English ones from the server (server/pm-tools.ts).
 * server/test/mcp.test.ts fails when a method has no line here.
 */
export const SDLC_ABOUT: Record<string, string> = {
  projects_list: tr('ui.mcp.projects_cycles_how_many_tasks'), changes_since: tr('ui.mcp.what_is_new_since_last'),
  tasks_list: tr('ui.mcp.find_tasks_by_cycle_step'), task_get: tr('ui.mcp.the_whole_task_description_discussion'),
  task_create: tr('ui.mcp.create_a_task_can_be'), task_update: tr('ui.mcp.title_description_priority_assignee_parent'), task_move: tr('ui.mcp.move_to_another_step_or'),
  task_start: tr('ui.mcp.start_the_steps_agent_now'), task_stop: tr('ui.runtimes.stop_the_agent'), task_comment: tr('ui.mcp.write_in_the_discussion_or'), task_delete: tr('ui.mcp.delete_tasks_with_their_subtasks'), task_wait: tr('ui.mcp.wait_for_the_end_an'),
  watch_save: tr('ui.mcp.watch_tasks_or_the_time'), watch_end: tr('ui.mcp.stop_watching'),
  file_upload: tr('ui.mcp.address_for_uploading_a_file'), file_get: tr('ui.mcp.open_a_tasks_file_image'),
  cycle_get: tr('ui.mcp.steps_of_a_cycle_and'), cycle_create: tr('ui.new_cycle.create_cycle'), cycle_rename: tr('ui.mcp.rename_a_cycle'), cycle_prompt: tr('ui.builder.system_prompt_of_the_cycle'), cycle_queue: tr('ui.mcp.how_a_cycle_takes_tasks'), cycle_schedule: tr('ui.mcp.schedule_of_a_cycles_entry'), input_add: tr('ui.mcp.add_an_entry_with_its'), cycle_delete: tr('ui.mcp.delete_a_cycle_with_its'),
  step_add: tr('ui.builder.add_step'), step_update: tr('ui.mcp.change_a_step_assignee_skill'), step_link: tr('ui.mcp.link_steps_or_remove_a'), step_delete: tr('ui.mcp.remove_a_step_or_an'),
  agents_list: tr('ui.mcp.agents_role_model_skills_where'), agent_save: tr('ui.mcp.create_or_change_an_agent'), agent_access: tr('ui.mcp.give_an_agent_secrets_connectors'), agent_delete: tr('ui.agents.delete_agent'),
  skills_list: tr('ui.mcp.skills_with_descriptions'), skill_get: tr('ui.mcp.full_text_of_a_skill'), skill_save: tr('ui.mcp.create_or_change_a_skill'), skill_delete: tr('ui.skills.delete_skill'), runtime_install: tr('ui.mcp.install_a_skill_or_an'), connector_save: tr('ui.mcp.connect_a_connector'),
  spend_report: tr('ui.mcp.what_the_work_cost_by'), accounts_list: tr('ui.mcp.subscriptions_and_pools_limits_left'), pool_save: tr('ui.mcp.create_or_change_a_pool'), pool_delete: tr('ui.pools.delete_pool'),
  project_create: tr('ui.mcp.create_a_project_with_a'), project_delete: tr('ui.mcp.delete_a_project_with_its'), project_update: tr('ui.mcp.name_key_and_prompt_of'), members_list: tr('ui.mcp.people_of_the_organization'), member_change: tr('ui.mcp.invite_remove_change_the_role'), secrets_list: tr('ui.mcp.names_of_secrets_without_values'), secret_delete: tr('ui.secrets.delete_secret'),
}
export const SDLC_GROUPS: Array<[string, string[]]> = [
  [tr('ui.consent.tasks'), ['tasks_list', 'task_get', 'task_create', 'task_update', 'task_move', 'task_start', 'task_stop', 'task_comment', 'task_delete', 'file_upload', 'file_get', 'task_wait', 'changes_since', 'watch_save', 'watch_end']],
  [tr('ui.mcp.projects_and_cycles'), ['projects_list', 'project_create', 'project_update', 'project_delete', 'cycle_get', 'cycle_create', 'cycle_rename', 'cycle_prompt', 'cycle_queue', 'cycle_schedule', 'input_add', 'cycle_delete', 'step_add', 'step_update', 'step_link', 'step_delete']],
  [tr('ui.mcp.agents_and_skills'), ['agents_list', 'agent_save', 'agent_access', 'agent_delete', 'skills_list', 'skill_get', 'skill_save', 'skill_delete', 'runtime_install', 'connector_save']],
  [tr('ui.mcp.spend_and_subscriptions'), ['spend_report', 'accounts_list', 'pool_save', 'pool_delete']],
  [tr('ui.mcp.people_and_secrets'), ['members_list', 'member_change', 'secrets_list', 'secret_delete']],
]
