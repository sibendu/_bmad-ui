import { createRoute, redirect } from "@tanstack/react-router"
import { analyticsLayoutRoute } from "./analytics"

export const analyticsSessionsRoute = createRoute({
  getParentRoute: () => analyticsLayoutRoute,
  path: "sessions",
  beforeLoad: () => {
    throw redirect({ to: "/sessions" })
  },
})
