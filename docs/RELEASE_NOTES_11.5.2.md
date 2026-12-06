# Lights Out v11.5.2 (Windows)

## Installed copies update in place

When a new version is out, a copy installed with Setup now downloads that
version's installer: About › **Download verified installer**. Quit Lights Out
and run it. The installer upgrades the install where it is, keeping the Start
menu and desktop shortcuts, Run at login and the Add/Remove Programs entry.
Before, the update was always the portable ZIP, so the installed copy stayed on
the old version.

Lights Out checks the installer's size and SHA-256 against The Proof Foundry's
release record, saves it to Downloads, and never runs it for you. Setup will
not run while Lights Out is open. Portable copies still get the ZIP. Setup now
also upgrades an install in a custom folder where it is, instead of adding a
second install.

## Downloads on slower connections

An update download no longer has a fixed two-minute limit. It stops only if no
data arrives for 60 seconds, with a two-hour backstop, so the ~150 MB update
finishes on slow connections too.

## Update badge

The footer's update badge now appears as soon as the check at launch finds an
update. Before, it could stay hidden until the next check four hours later.

## Updating from v11.5.1 or earlier

Those versions update with their own, older updater. They offer the portable
ZIP, and their download stops after two minutes, which is not enough on a
connection slower than about 10 Mbit/s. To move an installed copy to v11.5.2,
quit Lights Out and run the v11.5.2 installer from
[theprooffoundry.com/lights-out](https://theprooffoundry.com/lights-out/) or the
GitHub release. From v11.5.2 on, installed copies update from About.
