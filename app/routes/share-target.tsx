import { redirect } from "react-router";

/** The service worker normally answers this. Reaching the server means it is not running yet, so just open Photos. */
export const action = () => redirect("/dashboard/photos");
export const loader = () => redirect("/dashboard/photos");
