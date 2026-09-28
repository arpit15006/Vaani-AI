import { describe, expect, it } from "vitest"
import { buildDirectory, contactsFromMemories, directoryAliases, directoryNames, findPeople } from "./directory"
import type { Contact } from "@/lib/workspace/types"

const contacts: Contact[] = [
  { name: "Priya Sharma", email: "priya@acme.example", source: "contacts" },
  { name: "priya", email: "priya@acme.example", source: "inbox" },
  { name: "Priya Sharma", email: "priya.personal@mail.example", source: "other" },
  { name: "Rahul Verma", email: "rahul@mentors.example", source: "other" },
  { name: "Vercel", email: "notifications@vercel.com", source: "inbox" },
  { name: "Arpit Patel", email: "arpit@x.example", source: "contacts" },
]

describe("people directory", () => {
  it("reads 'X's email is ...' facts from memories", () => {
    expect(contactsFromMemories(["Remember Utkarsh's email is utkarsh.k@example.com", "Prefers mornings"])).toEqual([
      { name: "Utkarsh", email: "utkarsh.k@example.com", source: "memory" },
    ])
    expect(contactsFromMemories(["My friend Neha Gupta's email id: neha.g@x.example."])[0]).toMatchObject({ name: "Neha Gupta", email: "neha.g@x.example" })
  })

  it("merges sources: one person per name, the saved contact's address first; no owner, no no-reply senders", () => {
    const dir = buildDirectory({ contacts, memories: ["Remember Utkarsh's email is utkarsh.k@example.com"], ownerEmail: "arpit@x.example" })
    const priya = dir.find((p) => p.name === "Priya Sharma")!
    expect(priya.emails).toEqual(["priya@acme.example", "priya.personal@mail.example"])
    expect(dir.map((p) => p.name)).toEqual(expect.arrayContaining(["Utkarsh", "Priya Sharma", "Rahul Verma"]))
    expect(dir.some((p) => p.name === "Arpit Patel" || p.name === "Vercel")).toBe(false)
  })

  it("finds people by name, first name, prefix, address and sound", () => {
    const dir = buildDirectory({ contacts, memories: ["Utkarsh's email is utkarsh.k@example.com"] })
    expect(findPeople(dir, "Priya")[0]).toMatchObject({ name: "Priya Sharma", email: "priya@acme.example", via: "name" })
    expect(findPeople(dir, "rah")[0]).toMatchObject({ name: "Rahul Verma", via: "start of name" })
    expect(findPeople(dir, "Udkars")[0]).toMatchObject({ name: "Utkarsh", via: "sounds like" })
    expect(findPeople(dir, "Uttarj")[0]).toMatchObject({ name: "Utkarsh" })
    expect(findPeople(dir, "rahul@mentors.example")[0]).toMatchObject({ name: "Rahul Verma", via: "address" })
    expect(findPeople(dir, "Zebediah")).toEqual([])
  })

  it("learned spellings attach to the person and win outright", () => {
    const dir = buildDirectory({ contacts, memories: ["Utkarsh's email is utkarsh.k@example.com"], aliases: [{ heard: "Ronnie", name: "Utkarsh", email: "utkarsh.k@example.com" }] })
    expect(findPeople(dir, "ronnie")[0]).toMatchObject({ name: "Utkarsh", via: "learned spelling" })
    expect(directoryAliases(dir)).toEqual({ ronnie: "Utkarsh" })
    expect(directoryNames(dir)).toEqual(expect.arrayContaining(["Utkarsh", "Priya Sharma", "Priya", "Sharma"]))
  })
})
