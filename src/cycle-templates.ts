/**
 * The template store of «Новый цикл»: ready cycles from the household to development. A person picks one, sees
 * its steps and gets a working cycle. Written as a cycle drafted from words (src/draft.ts), so both are created the same
 * way; no browser types here, the tests read this file.
 *
 * One new agent for everything outside code: it searches, compares, writes and plans, and leads the task in one session.
 * Code goes to the template team (src/templates.ts). A step that offers a choice asks by itself, so there is no step for
 * a person before the last one, except before a release.
 */
import { locale, tr } from './i18n.ts'
import type { CycleDraft, DraftAgent, DraftStep } from './draft.ts'
import { defaultFlows, serviceFlow } from './new-project.ts'
import { acceptStep } from './templates.ts'

export const SECTIONS = ['home', 'life', 'work', 'development'] as const
export type Section = typeof SECTIONS[number]
export const sectionName = (s: Section) => ({ home: tr('templates.cycle_templates.home'), life: tr('templates.cycle_templates.life'), work: tr('templates.cycle_templates.work'), development: tr('templates.cycle_templates.development') })[s]
export interface CycleTemplate {
  name: string; about: string; icon: string; section: Section
  steps: DraftStep[]
  /** What to write in the first task; none: the cycle starts by itself and opens on its scheme. */
  first?: { title: string; desc: string }
  /** One of the cycles written as a scheme, with its own arrows (src/new-project.ts). */
  scheme?: 'development' | 'service'
}

export const ASSISTANT = 'assistant'
export const assistant = (): DraftAgent => ({
  name: ASSISTANT, role: tr('templates.cycle_templates.assistant_searches_compares_writes_and'), why: tr('templates.cycle_templates.things_that_need_no_code'), size: 'middle', connectors: [],
  tools: ['Read', 'Write', 'Edit', 'Grep', 'Glob', 'WebSearch', 'WebFetch'],
  prompt: tr('templates.cycle_templates.you_help_a_person_with'),
})

const a = (title: string, about: string, ask: string): DraftStep => ({ kind: 'step', title, about, agent: ASSISTANT, ask })
const accept = (): DraftStep => { const a = acceptStep(); return { kind: 'human', title: a.title, about: a.subtitle, icon: a.icon } }
const dev = (title: string, about: string, ask: string, skill?: string): DraftStep => ({ kind: 'step', title, about, agent: 'dev', ask, ...(skill ? { skill } : {}) })
const check = (back: string, ask: string): DraftStep => ({ kind: 'step', title: tr('templates.promo.review'), about: tr('templates.cycle_templates.a_fresh_look_at_the'), agent: 'checker', skill: 'check', pinned: true, ask: tr('templates.cycle_templates.if_something_needs_fixing_end', { ask, back }) })
/** Work in code reaches people only after a person's yes. */
const release = (back: string): DraftStep[] => [
  { kind: 'human', title: tr('templates.cycle_templates.decision'), about: tr('templates.cycle_templates.release_or_keep_working') },
  { kind: 'step', title: tr('templates.promo.release'), about: tr('templates.cycle_templates.merge_and_roll_out'), agent: 'releaser', skill: 'ship', pinned: true, fresh: true, ask: tr('templates.cycle_templates.release_the_work_if_it', { back }) },
]
const made = (section: Section, name: string, icon: string, about: string, title: string, desc: string, steps: DraftStep[]): CycleTemplate =>
  ({ section, name, icon, about, first: { title, desc }, steps })
/** An older template: its steps are read from its scheme, in the order they stand there. */
const scheme = (id: 'development' | 'service', icon: string, about: string, first?: CycleTemplate['first']): CycleTemplate => {
  const f = id === 'service' ? serviceFlow() : defaultFlows()[0]
  return { section: 'development', name: f.name, icon, about, first, scheme: id, steps: f.nodes.flatMap(({ id, data: d }): DraftStep[] =>
    (d.kind === 'step' || d.kind === 'human') && f.edges.some(e => e.source === id) ? [{ kind: d.kind, title: d.title, about: d.subtitle, agent: d.agent, skill: d.skill || undefined, ask: d.prompt, icon: d.icon }] : []) }
}

const byLanguage = new Map<string, CycleTemplate[]>()
/** The templates in the language of now, the same objects each time. */
export function cycleTemplates(): CycleTemplate[] {
  const have = byLanguage.get(locale()) ?? all()
  byLanguage.set(locale(), have)
  return have
}
const all = (): CycleTemplate[] => [
  made('home', tr('templates.cycle_templates.shopping'), 'cart', tr('templates.cycle_templates.where_its_cheaper_and_what'), tr('templates.cycle_templates.what_to_buy'), tr('templates.cycle_templates.what_for_budget_city_what'), [
    a(tr('ui.app.list'), tr('templates.cycle_templates.what_exactly_is_needed'), tr('templates.cycle_templates.turn_the_request_into_a')),
    a(tr('templates.cycle_templates.comparison'), tr('templates.cycle_templates.options_with_prices_you_choose'), tr('templates.cycle_templates.for_the_main_items_find')),
    a(tr('templates.cycle_templates.cart'), tr('templates.cycle_templates.links_total_where_to_order'), tr('templates.cycle_templates.sum_up_the_choice_a')), accept()]),
  made('home', tr('templates.cycle_templates.menu_for_the_week'), 'food', tr('templates.cycle_templates.dishes_and_a_grocery_list'), tr('templates.cycle_templates.menu_for_the_week'), tr('templates.cycle_templates.how_many_people_what_you'), [
    a(tr('templates.cycle_templates.menu'), tr('templates.cycle_templates.dishes_by_day_change_what'), tr('templates.cycle_templates.make_a_menu_for_the')),
    a(tr('templates.cycle_templates.recipes'), tr('templates.cycle_templates.short_step_by_step'), tr('templates.cycle_templates.give_a_short_recipe_for')),
    a(tr('templates.cycle_templates.groceries'), tr('templates.cycle_templates.one_list_by_store_section'), tr('templates.cycle_templates.put_the_groceries_into_one')), accept()]),
  made('home', tr('templates.cycle_templates.renovation'), 'hammer', tr('templates.cycle_templates.estimate_materials_order_of_work'), tr('templates.cycle_templates.what_are_we_renovating'), tr('templates.cycle_templates.dimensions_what_is_there_now'), [
    a(tr('templates.cycle_templates.concept'), tr('templates.cycle_templates.scope_of_work_and_options'), tr('templates.cycle_templates.describe_the_scope_of_work')),
    a(tr('templates.cycle_templates.estimate'), tr('templates.cycle_templates.materials_and_labour_with_prices'), tr('templates.cycle_templates.work_out_the_estimate_for')),
    a(tr('templates.cycle_templates.work_plan'), tr('templates.cycle_templates.what_follows_what_and_whom'), tr('templates.cycle_templates.set_out_the_work_by')), accept()]),
  made('home', tr('templates.cycle_templates.moving'), 'box', tr('templates.cycle_templates.what_when_and_who_does'), tr('templates.cycle_templates.moving_from_where_to_where'), tr('templates.cycle_templates.date_size_of_the_flat'), [
    a(tr('templates.cycle_templates.plan'), tr('templates.cycle_templates.to_dos_by_week_up'), tr('templates.cycle_templates.make_a_plan_from_today')),
    a(tr('templates.cycle_templates.mover'), tr('templates.cycle_templates.three_options_with_prices_you'), tr('templates.cycle_templates.find_three_moving_options_price')),
    a(tr('templates.cycle_templates.boxes'), tr('templates.cycle_templates.what_to_pack_and_how'), tr('templates.cycle_templates.give_a_packing_list_by')), accept()]),
  made('home', tr('templates.cycle_templates.cleaning'), 'clean', tr('templates.cycle_templates.a_plan_by_room_and'), tr('templates.cycle_templates.tidy_up'), tr('templates.cycle_templates.which_rooms_how_much_time'), [
    a(tr('templates.cycle_templates.walk_through'), tr('templates.cycle_templates.what_to_clean_in_each'), tr('templates.cycle_templates.split_the_cleaning_by_room')),
    a(tr('templates.cycle_templates.schedule'), tr('templates.cycle_templates.by_day_and_person'), tr('templates.cycle_templates.spread_the_work_over_the')), accept()]),
  made('home', tr('templates.cycle_templates.bills'), 'receipt', tr('templates.cycle_templates.what_to_pay_and_by'), tr('templates.cycle_templates.bills_for_the_month'), tr('templates.cycle_templates.attach_the_bills_or_list'), [
    a(tr('templates.cycle_templates.collecting'), tr('templates.cycle_templates.all_bills_in_one_table'), tr('templates.cycle_templates.put_the_bills_into_a')),
    a(tr('templates.cycle_templates.reconciliation'), tr('templates.cycle_templates.what_went_up_and_where'), tr('templates.cycle_templates.check_the_amounts_against_last')),
    a(tr('templates.cycle_templates.payment_plan'), tr('templates.cycle_templates.by_date_with_a_total'), tr('templates.cycle_templates.give_the_order_of_payments')), accept()]),

  made('life', tr('templates.cycle_templates.trip'), 'plane', tr('templates.cycle_templates.route_tickets_a_place_to'), tr('templates.cycle_templates.where_youre_going_or_why'), tr('templates.cycle_templates.dates_how_many_of_you'), [
    a(tr('templates.cycle_templates.options'), tr('templates.cycle_templates.three_directions_travel_stay_price'), tr('templates.cycle_templates.offer_three_different_trips_travel')),
    a(tr('templates.cycle_templates.route'), tr('templates.cycle_templates.a_plan_by_day_tickets'), tr('templates.cycle_templates.set_out_the_chosen_trip')),
    a(tr('templates.cycle_templates.packing'), tr('templates.cycle_templates.documents_things_to_dos_before'), tr('templates.cycle_templates.give_a_packing_list_for')), accept()]),
  made('life', tr('templates.cycle_templates.health_check_up'), 'health', tr('templates.cycle_templates.which_tests_and_where_to'), tr('templates.cycle_templates.check_my_health'), tr('templates.cycle_templates.age_sex_what_bothers_you'), [
    a(tr('templates.cycle_templates.what_to_check'), tr('templates.cycle_templates.a_list_of_tests_for'), tr('templates.cycle_templates.using_clinical_guidelines_list_the')),
    a(tr('templates.cycle_templates.where_to_book'), tr('templates.cycle_templates.clinics_prices_what_is_free'), tr('templates.cycle_templates.find_where_to_do_this')),
    a(tr('templates.cycle_templates.preparation'), tr('templates.cycle_templates.how_to_prepare_and_what'), tr('templates.cycle_templates.put_together_a_memo_order')), accept()]),
  made('life', tr('templates.cycle_templates.celebration'), 'party', tr('templates.cycle_templates.idea_guests_menu_plan_of'), tr('templates.cycle_templates.what_are_we_celebrating'), tr('templates.cycle_templates.date_how_many_guests_their'), [
    a(tr('templates.cycle_templates.ideas'), tr('templates.cycle_templates.three_scenarios_you_choose'), tr('templates.cycle_templates.offer_three_scenarios_for_the')),
    a(tr('templates.cycle_templates.preparation'), tr('templates.cycle_templates.place_food_shopping_invitation'), tr('templates.cycle_templates.set_out_the_preparation_the')),
    a(tr('templates.cycle_templates.plan_of_the_day'), tr('templates.cycle_templates.by_the_hour_who_is'), tr('templates.cycle_templates.give_an_hourly_plan_of')), accept()]),
  made('life', tr('templates.cycle_templates.gift'), 'gift', tr('templates.cycle_templates.ideas_for_the_person_and'), tr('templates.cycle_templates.who_is_the_gift_for'), tr('templates.cycle_templates.occasion_age_interests_budget_by'), [
    a(tr('templates.cycle_templates.ideas'), tr('templates.cycle_templates.five_ideas_you_choose'), tr('templates.cycle_templates.offer_five_different_ideas_for')),
    a(tr('templates.cycle_templates.where_to_buy'), tr('templates.cycle_templates.options_price_delivery_time'), tr('templates.cycle_templates.find_the_chosen_gift_2')), accept()]),
  made('life', tr('templates.cycle_templates.learning'), 'study', tr('templates.cycle_templates.plan_materials_self_check'), tr('templates.cycle_templates.what_to_learn'), tr('templates.cycle_templates.what_you_can_already_do'), [
    a(tr('templates.cycle_templates.goal'), tr('templates.cycle_templates.what_youll_be_able_to'), tr('templates.cycle_templates.state_a_goal_that_can')),
    a(tr('templates.cycle_templates.plan'), tr('templates.cycle_templates.by_week_with_materials'), tr('templates.cycle_templates.make_a_plan_by_week')),
    a(tr('templates.cycle_templates.practice'), tr('templates.cycle_templates.exercises_and_check_questions'), tr('templates.cycle_templates.for_each_week_give_an')), accept()]),
  made('life', tr('templates.cycle_templates.workouts'), 'sport', tr('templates.cycle_templates.a_programme_for_your_goal'), tr('templates.cycle_templates.what_i_want_from_training'), tr('templates.cycle_templates.age_experience_injuries_days_a'), [
    a(tr('templates.cycle_templates.assessment'), tr('templates.cycle_templates.goal_and_limits'), tr('templates.cycle_templates.clarify_the_goal_and_the')),
    a(tr('templates.cycle_templates.programme'), tr('templates.cycle_templates.four_weeks_day_by_day'), tr('templates.cycle_templates.make_a_four_week_programme')),
    a(tr('templates.cycle_templates.routine'), tr('templates.cycle_templates.food_sleep_how_to_track'), tr('templates.cycle_templates.give_short_advice_on_food')), accept()]),
  made('life', tr('templates.cycle_templates.family_budget'), 'wallet', tr('templates.cycle_templates.where_the_money_goes_and'), tr('templates.cycle_templates.budget_for_the_month'), tr('templates.cycle_templates.income_regular_payments_a_statement'), [
    a(tr('templates.cycle_templates.picture'), tr('templates.cycle_templates.income_and_spending_by_group'), tr('templates.cycle_templates.group_income_and_spending_check')),
    a(tr('templates.cycle_templates.where_to_save'), tr('templates.cycle_templates.options_with_amounts_you_choose'), tr('templates.cycle_templates.find_5_7_places_to')),
    a(tr('templates.cycle_templates.plan'), tr('templates.cycle_templates.limits_for_the_month_and'), tr('templates.cycle_templates.make_a_budget_for_the')), accept()]),
  made('life', tr('templates.cycle_templates.job_search'), 'job', tr('templates.cycle_templates.openings_cv_preparation'), tr('templates.cycle_templates.what_job_im_looking_for'), tr('templates.cycle_templates.cv_as_a_file_city'), [
    a(tr('templates.cycle_templates.openings'), tr('templates.cycle_templates.suitable_ones_with_links_you'), tr('templates.cycle_templates.find_up_to_ten_fresh')),
    a(tr('templates.cycle_templates.cv'), tr('templates.cycle_templates.for_the_chosen_openings'), tr('templates.cycle_templates.rewrite_the_cv_for_the')),
    a(tr('templates.cycle_templates.interview'), tr('templates.cycle_templates.questions_answers_what_to_ask'), tr('templates.cycle_templates.prepare_the_person_what_is')), accept()]),

  made('work', tr('templates.cycle_templates.research'), 'research', tr('templates.cycle_templates.an_answer_with_sources'), tr('templates.cycle_templates.what_to_find_out'), tr('templates.cycle_templates.why_you_need_it_what'), [
    a(tr('ui.question.question'), tr('templates.cycle_templates.what_we_look_for_and'), tr('templates.cycle_templates.split_the_question_into_3')),
    a(tr('ui.multi_picker.search'), tr('templates.cycle_templates.facts_from_several_sources'), tr('templates.cycle_templates.collect_facts_on_each_part')),
    a(tr('templates.cycle_templates.conclusion'), tr('templates.cycle_templates.a_short_answer_and_what'), tr('templates.cycle_templates.start_with_the_answer_in')), accept()]),
  made('work', tr('templates.cycle_templates.article'), 'article', tr('templates.cycle_templates.from_an_outline_to_a'), tr('templates.cycle_templates.what_the_article_is_about'), tr('templates.cycle_templates.for_whom_where_itll_be'), [
    a(tr('templates.cycle_templates.plan'), tr('templates.cycle_templates.main_idea_and_structure_you'), tr('templates.cycle_templates.offer_the_main_idea_three')),
    a(tr('ui.legal.draft'), tr('templates.cycle_templates.full_text'), tr('templates.cycle_templates.write_the_whole_text_to')),
    a(tr('templates.cycle_templates.editing'), tr('templates.cycle_templates.shorter_sharper_no_mistakes'), tr('templates.cycle_templates.reread_it_as_a_strict')), accept()]),
  made('work', tr('templates.cycle_templates.posts'), 'posts', tr('templates.cycle_templates.a_plan_and_texts_for'), tr('templates.cycle_templates.what_the_posts_are_about'), tr('templates.cycle_templates.platform_for_whom_goal_how'), [
    a(tr('templates.cycle_templates.topics'), tr('templates.cycle_templates.a_list_with_first_lines'), tr('templates.cycle_templates.offer_twice_as_many_topics')),
    a(tr('templates.cycle_templates.texts'), tr('templates.cycle_templates.finished_posts_for_the_platform'), tr('templates.cycle_templates.write_the_posts_for_the')),
    a(tr('templates.cycle_templates.calendar'), tr('templates.cycle_templates.what_to_publish_and_when'), tr('templates.cycle_templates.spread_the_posts_over_days')), accept()]),
  made('work', tr('templates.cycle_templates.letters_to_customers'), 'mail', tr('templates.cycle_templates.a_mailing_or_a_reply'), tr('templates.cycle_templates.whom_we_write_to_and'), tr('templates.cycle_templates.occasion_what_is_known_about'), [
    a(tr('templates.cycle_templates.concept'), tr('templates.cycle_templates.to_whom_about_what_what'), tr('templates.cycle_templates.work_out_who_the_recipient')),
    a(tr('templates.cycle_templates.letters'), tr('templates.cycle_templates.two_versions_you_choose'), tr('templates.cycle_templates.write_two_versions_of_the')),
    a(tr('templates.cycle_templates.to_send'), tr('templates.cycle_templates.finished_text_and_a_reminder'), tr('templates.cycle_templates.finish_the_chosen_one_subject')), accept()]),
  made('work', tr('templates.cycle_templates.presentation'), 'slides', tr('templates.cycle_templates.story_slides_speech'), tr('templates.cycle_templates.what_the_presentation_is_about'), tr('templates.cycle_templates.to_whom_how_many_minutes'), [
    a(tr('templates.cycle_templates.story'), tr('templates.cycle_templates.main_idea_and_slides_you'), tr('templates.cycle_templates.offer_the_main_idea_and')),
    a(tr('templates.cycle_templates.slides'), tr('templates.cycle_templates.a_finished_file'), tr('templates.cycle_templates.build_the_presentation_as_a')),
    a(tr('templates.cycle_templates.speech'), tr('templates.cycle_templates.what_to_say_and_hard'), tr('templates.cycle_templates.write_what_to_say_on')), accept()]),
  made('work', tr('templates.cycle_templates.meeting'), 'meeting', tr('templates.cycle_templates.agenda_before_results_after'), tr('templates.cycle_templates.what_the_meeting_is_about'), tr('templates.cycle_templates.wholl_be_there_what_to'), [
    a(tr('templates.cycle_templates.agenda'), tr('templates.cycle_templates.questions_time_what_to_prepare'), tr('templates.cycle_templates.draw_up_an_agenda_what')),
    a(tr('templates.cycle_templates.results'), tr('templates.cycle_templates.decisions_and_assignments_from_your'), tr('templates.cycle_templates.ask_for_the_notes_or')), accept()]),
  made('work', tr('templates.cycle_templates.hiring'), 'hire', tr('templates.cycle_templates.job_ad_questions_comparison'), tr('templates.cycle_templates.whom_were_looking_for'), tr('templates.cycle_templates.tasks_for_the_first_six'), [
    a(tr('templates.cycle_templates.job_ad'), tr('templates.cycle_templates.who_is_needed_and_the'), tr('templates.cycle_templates.describe_what_the_person_will')),
    a(tr('templates.cycle_templates.interview'), tr('templates.cycle_templates.questions_and_a_rating_scale'), tr('templates.cycle_templates.write_questions_about_past_work')),
    a(tr('templates.cycle_templates.comparison'), tr('templates.cycle_templates.candidates_side_by_side_on'), tr('templates.cycle_templates.ask_for_the_cvs_and')), accept()]),
  made('work', tr('templates.cycle_templates.competitors'), 'rivals', tr('templates.cycle_templates.who_they_are_prices_where'), tr('templates.cycle_templates.whom_to_compare_with'), tr('templates.cycle_templates.your_product_market_known_competitors'), [
    a(tr('templates.cycle_templates.who_they_are'), tr('templates.cycle_templates.direct_and_indirect'), tr('templates.cycle_templates.find_5_8_competitors_direct')),
    a(tr('templates.cycle_templates.comparison'), tr('templates.cycle_templates.prices_features_reviews'), tr('templates.cycle_templates.compare_them_in_a_table')),
    a(tr('templates.cycle_templates.conclusion'), tr('templates.cycle_templates.where_youre_stronger_and_what'), tr('templates.cycle_templates.say_where_we_are_stronger')), accept()]),

  made('development', tr('templates.cycle_templates.new_feature'), 'feature', tr('templates.cycle_templates.from_idea_to_release'), tr('templates.cycle_templates.what_should_appear'), tr('templates.cycle_templates.for_whom_how_its_used'), [
    dev(tr('templates.cycle_templates.concept'), tr('templates.cycle_templates.what_a_person_will_see'), tr('templates.cycle_templates.look_at_the_code_and')),
    dev(tr('templates.cycle_templates.development'), tr('templates.cycle_templates.code_and_a_test'), tr('templates.cycle_templates.build_what_was_agreed_and'), 'implement'),
    check(tr('templates.cycle_templates.development'), tr('templates.cycle_templates.check_the_finished_work_against')), ...release(tr('templates.cycle_templates.development'))]),
  made('development', tr('templates.cycle_templates.fix_a_bug'), 'bug', tr('templates.cycle_templates.reproduce_find_the_cause_fix'), tr('templates.cycle_templates.what_broke'), tr('templates.cycle_templates.what_you_did_what_you'), [
    dev(tr('templates.cycle_templates.reproduce'), tr('templates.cycle_templates.catch_the_error_and_its'), tr('templates.cycle_templates.reproduce_the_error_yourself_and')),
    dev(tr('templates.cycle_templates.fix'), tr('templates.cycle_templates.the_fix_and_a_test'), tr('templates.cycle_templates.fix_the_cause_with_the'), 'implement'),
    check(tr('templates.cycle_templates.fix'), tr('templates.cycle_templates.check_that_the_error_no')), ...release(tr('templates.cycle_templates.fix'))]),
  made('development', tr('templates.cycle_templates.refactoring'), 'refactor', tr('templates.cycle_templates.simpler_code_same_behaviour'), tr('templates.cycle_templates.what_to_simplify'), tr('templates.cycle_templates.the_place_in_the_code'), [
    dev(tr('templates.cycle_templates.safety_net'), tr('templates.cycle_templates.tests_for_todays_behaviour'), tr('templates.cycle_templates.check_that_tests_hold_todays')),
    dev(tr('templates.cycle_templates.simplify'), tr('templates.cycle_templates.fewer_layers_and_repeats'), tr('templates.cycle_templates.simplify_this_place_in_small'), 'simplify'),
    check(tr('templates.cycle_templates.simplify'), tr('templates.cycle_templates.the_behaviour_must_stay_the')), ...release(tr('templates.cycle_templates.simplify'))]),
  made('development', tr('templates.cycle_templates.version_release'), 'ship', tr('templates.cycle_templates.check_describe_roll_out'), tr('templates.cycle_templates.which_version_were_releasing'), tr('templates.cycle_templates.what_should_go_in_when'), [
    dev(tr('templates.cycle_templates.contents'), tr('templates.cycle_templates.what_went_in_and_what'), tr('templates.cycle_templates.collect_the_changes_since_the')),
    dev(tr('templates.cycle_templates.description'), tr('templates.cycle_templates.whats_new_in_plain_words'), tr('templates.cycle_templates.write_what_is_new_in')),
    check(tr('templates.cycle_templates.contents'), tr('templates.cycle_templates.go_through_the_main_scenarios')), ...release(tr('templates.cycle_templates.contents'))]),
  made('development', tr('templates.cycle_templates.code_check'), 'review', tr('templates.cycle_templates.a_look_at_a_branch'), tr('templates.cycle_templates.what_to_check'), tr('templates.cycle_templates.a_link_to_the_pull'), [
    { kind: 'step', title: tr('templates.cycle_templates.review'), about: tr('templates.cycle_templates.bugs_data_permissions'), agent: 'checker', ask: tr('templates.cycle_templates.read_the_changes_and_run') },
    { kind: 'step', title: tr('templates.cycle_templates.summary'), about: tr('templates.cycle_templates.what_blocks_the_merge_by'), agent: 'checker', ask: tr('templates.cycle_templates.drop_guesses_and_matters_of') }, accept()]),
  made('development', tr('templates.cycle_templates.documentation'), 'docs', tr('templates.cycle_templates.a_clear_guide_to_the'), tr('templates.cycle_templates.what_to_describe'), tr('templates.cycle_templates.for_whom_where_it_is'), [
    dev(tr('templates.cycle_templates.reconciliation'), tr('templates.cycle_templates.what_exists_and_what_is'), tr('templates.cycle_templates.compare_the_documentation_with_the')),
    dev(tr('templates.cycle_templates.text'), tr('templates.cycle_templates.short_with_working_examples'), tr('templates.cycle_templates.write_or_fix_the_documentation')),
    check(tr('templates.cycle_templates.text'), tr('templates.cycle_templates.follow_the_text_as_a')), ...release(tr('templates.cycle_templates.text'))]),
  made('development', tr('templates.cycle_templates.technical_research'), 'scout', tr('templates.cycle_templates.which_solution_to_take_and'), tr('templates.cycle_templates.what_to_choose'), tr('templates.cycle_templates.why_load_constraints_what_youve'), [
    dev(tr('templates.cycle_templates.options'), tr('templates.cycle_templates.three_approaches_compared'), tr('templates.cycle_templates.find_2_4_approaches_for')),
    dev(tr('templates.cycle_templates.trial'), tr('templates.cycle_templates.a_small_experiment_with_numbers'), tr('templates.cycle_templates.try_the_best_option_in')),
    dev(tr('templates.cycle_templates.decision'), tr('templates.cycle_templates.what_we_take_and_the'), tr('templates.cycle_templates.say_what_we_take_and')), accept()]),
  made('development', tr('templates.cycle_templates.update_libraries'), 'deps', tr('templates.cycle_templates.fresh_versions_without_breakage'), tr('templates.cycle_templates.update_libraries'), tr('templates.cycle_templates.which_ones_or_all_what'), [
    dev(tr('ui.agents.overview'), tr('templates.cycle_templates.what_is_outdated_and_dangerous'), tr('templates.cycle_templates.look_at_outdated_libraries_and')),
    dev(tr('ui.runtime_setup.update'), tr('templates.cycle_templates.one_group_at_a_time'), tr('templates.cycle_templates.update_one_group_per_commit')),
    check(tr('ui.runtime_setup.update'), tr('templates.cycle_templates.the_main_scenarios_work_on')), ...release(tr('ui.runtime_setup.update'))]),
  scheme('development', 'code', tr('templates.cycle_templates.a_shared_cycle_with_a'), { title: tr('ui.new_task.what_needs_to_be_done'), desc: tr('ui.new_task.description_what_to_do_and') }),
  scheme('service', 'service', tr('templates.cycle_templates.scheduled_code_clean_up')),
]

/** What a template creates: a draft like the helper's, without the agent the organization already has. */
export const templateDraft = (x: CycleTemplate, agents: string[]): CycleDraft => ({
  name: x.name, start: { title: tr('shared.cycle_draft.inbox'), channel: 'chat' }, steps: x.steps, skills: [], needs: [],
  agents: x.steps.some(s => s.agent === ASSISTANT) && !agents.includes(ASSISTANT) ? [assistant()] : [],
})

/** Every word he typed is somewhere in the template: its name, what it is for, its section or a step's name. */
export const findTemplates = (q: string): CycleTemplate[] => {
  const plain = (s: string) => s.toLowerCase().replaceAll('ё', 'е'), words = plain(q).split(/\s+/).filter(Boolean)   // i18n: one letter in Russian typing
  return cycleTemplates().filter(x => { const all = plain([x.name, x.about, sectionName(x.section), ...x.steps.map(s => s.title)].join(' ')); return words.every(w => all.includes(w)) })
}
