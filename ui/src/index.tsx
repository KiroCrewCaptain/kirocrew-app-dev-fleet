/**
 * The bundle's entry: AppHost lazy-imports this module and renders its default
 * export as the app's page.
 *
 * It binds the name the host installed this app under and the host's
 * permission-scoped API client before any child renders, and
 * subscribes to the host's language generation, which is what repaints the page on
 * a language switch: `t` reads the active locale at call time, and this
 * component's re-render reaches every child.
 */
import { useAppApi, useAppInfo, useLanguageGeneration } from '@kirocrew/app-sdk'
import { bindAppName } from './appName'
import { bindAppApi } from './devFleetApi'
import DevFleetPage from './DevFleetPage'

export default function DevFleetApp() {
  bindAppName(useAppInfo()?.name)
  bindAppApi(useAppApi())
  useLanguageGeneration()
  return <DevFleetPage />
}
