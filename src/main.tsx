import './index.css'
import { loadLanguage } from './language'

// the texts come before the app: its files read them while they load (docs/localization.md)
void loadLanguage().then(() => import('./root.tsx'))
