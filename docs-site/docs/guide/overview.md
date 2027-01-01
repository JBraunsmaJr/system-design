# Overview

**Engineers Notebook** is an interactive, browser-based architectural modeling and requirements gathering tool
designed for engineering teams.

## Core Capabilities

- **Real-Time Peer-to-Peer Collaboration**: Collaborate live with teammates. All document state synchronizes directly
  browser-to-browser over WebRTC using Yjs CRDTs.
- **Architectural Diagramming**: Construct interactive system architectures, node topologies, and connection pathways.
- **Requirement Traceability**: Bi-directionally link diagram elements with engineering requirements, enabling intuitive
  drill-downs and scope tracking.
- **Program Increment (PI) Planning**: Plan capacity reservations, sprints, and milestones directly within interactive
  timelines.
- **Scenario Presentations**: Walk stakeholders through state transitions and system scenarios like presentation slides.

## Finding Your Way

Press **Ctrl+K** (**Cmd+K** on macOS), or choose **Jump to...** in the toolbar, then type and press Enter:

- **An id**, such as `TICKET-12`, or just its number. An id from before a ticket moved to the workspace works too.
- **A few words** of a title, in any order. Items are also found by what is written in them.
- **A component**, however deep in the diagram it is.
- **A vulnerability** found by a [workspace's scans](/guide/workspaces#security), by its CVE id, package or title.
- **A page**, such as `board` or `team`, a **demo**, or **another document**.

Finished work is listed after open work. In a [workspace](/guide/workspaces) you also find its tickets that the open
document does not have; those open in the workspace's own view, where Ctrl+K works as well.

**Ctrl+F** in the Requirements view still searches that view alone. The globe in its search box looks for the same words
everywhere.

## Architecture & Tenets

### 100% Static Single-Page Application

The application contains no runtime database or server-side business logic. It executes entirely within the client's
browser engine and can be hosted from any static web server, object storage bucket, or GitHub Pages.

### Peer-to-Peer State Synchronization

Document changes are tracked using CRDTs (Conflict-free Replicated Data Types) via Yjs. In a live session, document data
flows directly over encrypted WebRTC data channels between participants. It reaches a server only if you put a document
in a [workspace](/guide/workspaces), which keeps it on your organization's own store.

### Air-Gap & Private Network Friendly

The client bundle has zero external CDN dependencies (fonts and icons are fully bundled). When deployed in isolated or
classified networks, internal STUN/TURN and relay servers can be configured to keep all communication strictly
on-premises.

## Technology Stack

- **Framework**: React + TypeScript
- **Bundler & Tooling**: Vite
- **Diagram Canvas**: React Flow (`@xyflow/react`)
- **State & CRDT**: Yjs + `y-webrtc`
- **Icons & UI**: Lucide React + Tailwind CSS
