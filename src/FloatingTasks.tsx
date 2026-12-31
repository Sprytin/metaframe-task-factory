import { useLiveQuery } from 'dexie-react-hooks'
import { db } from './db'
import { TaskPanel } from './TaskPanel'
import { useUpTo } from './ui'
import { closeWin, floatTask, takeSeed, useWindows, type Win } from './floating'
import type { Flow, Project, Task } from './db'

type Data = { task: Task; flow: Flow; all: Task[]; project?: Project }

/** Detached task windows live above every view, so he can keep a task in sight while he works elsewhere. A phone has no room for them. */
export function FloatingTasks() {
  const wins = useWindows(), phone = useUpTo(640)
  return phone ? null : <>{wins.map(w => <FloatingTask key={w.taskId} win={w} />)}</>
}

function FloatingTask({ win }: { win: Win }) {
  const live = useLiveQuery(async () => {
    const task = await db.tasks.get(win.taskId)
    if (!task) return null
    const [flow, all, project] = await Promise.all([db.flows.get(task.flowId), db.tasks.where('flowId').equals(task.flowId).toArray(), db.projects.get(task.projectId)])
    return flow ? { task, flow, all, project } : null
  }, [win.taskId])
  // the sheet's own data draws the window at once while the live query catches up
  const data = live === undefined ? takeSeed<Data>(win.taskId) : live
  if (data === undefined) return null
  if (data === null) { queueMicrotask(() => closeWin(win.taskId)); return null }
  return <TaskPanel task={data.task} all={data.all} flow={data.flow} project={data.project} win={win}
    onClose={() => closeWin(win.taskId)} onOpen={id => { closeWin(win.taskId); floatTask({ ...win, taskId: id, grab: undefined }) }} />
}
