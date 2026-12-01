"use strict";
/* The Control room design is "Deep ocean" (see admin-themes.css). Set before the page draws, so it never flashes. */
document.documentElement.dataset.skin = "2";
try { localStorage.removeItem("tz_admin_skin"); localStorage.removeItem("tz_admin_skin_hidden"); } catch (e) {}
