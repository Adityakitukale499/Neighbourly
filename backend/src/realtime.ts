import type { Server as HttpServer } from 'node:http'
import { Server } from 'socket.io'
import { userFromToken } from './auth.js'
import { config } from './config.js'
import type { ShopProduct } from './inventory.js'
import type { Order } from './orders.js'

let io: Server | undefined

export function startRealtime(httpServer: HttpServer): Server {
  io = new Server(httpServer, {
    cors: config.corsOrigins.length ? { origin: config.corsOrigins } : undefined,
  })

  // Rooms are chosen here, from the token. There are no client-driven join events, so a socket
  // only ever hears about its own orders and its society's catalogue, or about its own shop.
  io.use(async (socket, next) => {
    try {
      const user = await userFromToken(socket.handshake.auth?.token)
      if (!user) return next(new Error('Unauthorized'))
      if (user.role === 'CUSTOMER') await socket.join([`customer:${user.id}`, `society:${user.society?.id}`])
      else if (user.shop) await socket.join(`shop:${user.shop.id}`)
      next()
    } catch {
      next(new Error('Realtime is temporarily unavailable'))
    }
  })

  return io
}

/** Call only after the transaction has committed, so clients never see state that was rolled back. */
export function publishOrder(order: Order): void {
  io?.to(`customer:${order.customer.id}`).to(`shop:${order.shop.id}`).emit('order:upsert', order)
}

/**
 * Tells the shop exactly what changed, and tells customers who can see the shop only that its
 * catalogue changed (once, however many products changed); they re-fetch what they are allowed to see.
 */
export function publishProducts(shopId: string, products: ShopProduct[], societyIds: string[]): void {
  if (!io || products.length === 0) return
  for (const product of products) io.to(`shop:${shopId}`).emit('product:upsert', product)
  if (societyIds.length > 0) {
    io.to(societyIds.map((id) => `society:${id}`)).emit('catalog:changed', { shopId })
  }
}
