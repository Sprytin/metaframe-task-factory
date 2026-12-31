import { tr } from './i18n'
import { useState } from 'react'
import { db, type Project } from './db'
import { MarkdownField } from './Markdown'
import { SectionHead } from './ui'

/** A project's settings: for now its prompt, given to every agent at work in it. */
export function ProjectSettings({ project }: { project: Project }) {
  // the field shows what is typed at once; the base gets it after, so no letter is lost waiting for it (keyed by project)
  const [text, setText] = useState(project.prompt ?? '')
  return (
    <div className="page-read space-y-8">
      <section>
        <SectionHead title={tr('ui.project_settings.system_prompt_of_the_project')} />
        <MarkdownField value={text} onChange={v => { setText(v); void db.projects.update(project.id, { prompt: v }) }} minRows={10} placeholder={tr('ui.project_settings.what_every_agent_of_the')} />
        <div className="mt-1.5 px-1 text-xs leading-snug text-zinc-500">{tr('ui.project_settings.every_agent_of_the_project')}</div>
      </section>
    </div>
  )
}
