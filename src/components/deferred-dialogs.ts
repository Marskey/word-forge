import { defineAsyncComponent } from 'vue'
import DialogLoadStatus from './DialogLoadStatus.vue'

const feedback = { loadingComponent: DialogLoadStatus, errorComponent: DialogLoadStatus }
export const WordEditor = defineAsyncComponent({ ...feedback, loader: () => import('./WordEditor.vue') })
export const WordLookupDialog = defineAsyncComponent({ ...feedback, loader: () => import('./WordLookupDialog.vue') })
