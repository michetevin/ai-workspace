import { z } from 'zod'
import { activityInput,activityFile } from '../domain/contracts.ts'
export const sharedActivityData = activityInput.extend({file:activityFile.optional()})
export const activityRecord = z.object({id:z.uuid(),revision:z.int().positive(),data:sharedActivityData})
export const sharedReply = z.object({id:z.uuid(),author:z.string().max(254),text:z.string().min(1).max(4000),at:z.iso.datetime()})
export const fileVersion = z.object({revision:z.int().positive(),hash:z.string().regex(/^[a-f0-9]{64}$/),saved_at:z.iso.datetime(),saved_by:z.string().max(254)})
export type FileVersion = z.infer<typeof fileVersion>
export const liveUpdate = z.object({operation:z.uuid(),data:z.string().min(4).max(24000).regex(/^[A-Za-z0-9+/]+=*$/)})
export const roomTarget = z.object({project:z.uuid(),activity:z.uuid()})
