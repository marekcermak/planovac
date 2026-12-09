import { Camera, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Card, ErrorText } from '../components/ui'
import { useHousehold } from '../household/HouseholdProvider'
import type { Tables } from '../lib/database.types'
import { RECIPE_BUCKET, shrinkImage, useSignedUrls } from '../lib/images'
import { errorMessage, supabase } from '../lib/supabase'
import { todayIso } from '../stock/expiry'

type Note = Tables<'recipe_notes'>

const dateFmt = new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' })
const fmtDay = (iso: string) => dateFmt.format(new Date(`${iso}T12:00:00`))

/** Smaže fotky všech poznámek receptu (volá se před smazáním receptu; řádky smaže kaskáda). */
export async function removeRecipeNotePhotos(recipeId: string) {
  const { data } = await supabase.from('recipe_notes').select('photo_paths').eq('recipe_id', recipeId)
  const paths = (data ?? []).flatMap((n) => n.photo_paths)
  if (paths.length) await supabase.storage.from(RECIPE_BUCKET).remove(paths)
}

/** Deník receptu: poznámky a fotky z jednotlivých vaření (nejnovější nahoře). */
export function RecipeNotes({ recipeId }: { recipeId: string }) {
  const [notes, setNotes] = useState<Note[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    void supabase
      .from('recipe_notes')
      .select('*')
      .eq('recipe_id', recipeId)
      .order('made_on', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .then(({ data, error }) => {
        if (!alive) return
        if (error) setError(errorMessage(error))
        else setNotes(data)
      })
    return () => {
      alive = false
    }
  }, [recipeId])

  const allPaths = useMemo(() => notes.flatMap((n) => n.photo_paths), [notes])
  const urls = useSignedUrls(allPaths)

  async function remove(note: Note) {
    const { error } = await supabase.from('recipe_notes').delete().eq('id', note.id)
    if (error) return setError(errorMessage(error))
    if (note.photo_paths.length) await supabase.storage.from(RECIPE_BUCKET).remove(note.photo_paths)
    setNotes((ns) => ns.filter((n) => n.id !== note.id))
  }

  return (
    <Card title="Když jsme to dělali">
      <NoteForm recipeId={recipeId} onAdded={(n) => setNotes((ns) => [n, ...ns])} />
      <ErrorText>{error}</ErrorText>
      {notes.length > 0 && (
        <ul className="mt-4 space-y-4">
          {notes.map((n) => (
            <NoteItem key={n.id} note={n} urls={urls} onRemove={() => void remove(n)} />
          ))}
        </ul>
      )}
    </Card>
  )
}

function NoteItem({ note, urls, onRemove }: { note: Note; urls: Record<string, string>; onRemove: () => void }) {
  const { members } = useHousehold()
  const [confirm, setConfirm] = useState(false)
  const author = members.find((m) => m.user_id === note.created_by)?.display_name
  return (
    <li className="border-t border-neutral-100 pt-3 dark:border-neutral-800">
      <div className="mb-1 flex items-center gap-2 text-sm text-neutral-500">
        <span className="flex-1">
          {note.made_on ? fmtDay(note.made_on) : fmtDay(note.created_at.slice(0, 10))}
          {author && ` · ${author}`}
        </span>
        {confirm ? (
          <>
            <button type="button" onClick={onRemove} className="font-medium text-red-600">
              Smazat
            </button>
            <button type="button" onClick={() => setConfirm(false)} className="ml-2">
              Ne
            </button>
          </>
        ) : (
          <button type="button" aria-label="Smazat poznámku" onClick={() => setConfirm(true)} className="p-1">
            <Trash2 className="size-4" />
          </button>
        )}
      </div>
      {note.body && <p className="whitespace-pre-line">{note.body}</p>}
      {note.photo_paths.length > 0 && (
        <div className="mt-2 grid grid-cols-3 gap-2">
          {note.photo_paths.map((p) =>
            urls[p] ? (
              <a key={p} href={urls[p]} target="_blank" rel="noreferrer">
                <img src={urls[p]} alt="" className="aspect-square w-full rounded-xl object-cover" />
              </a>
            ) : (
              <div key={p} className="aspect-square rounded-xl bg-neutral-100 dark:bg-neutral-800" />
            ),
          )}
        </div>
      )}
    </li>
  )
}

function NoteForm({ recipeId, onAdded }: { recipeId: string; onAdded: (n: Note) => void }) {
  const { household } = useHousehold()
  const fileRef = useRef<HTMLInputElement>(null)
  const [body, setBody] = useState('')
  const [madeOn, setMadeOn] = useState(todayIso())
  const [photos, setPhotos] = useState<Blob[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const previews = useMemo(() => photos.map((b) => URL.createObjectURL(b)), [photos])
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews])

  async function addPhotos(files: FileList | null) {
    if (!files?.length) return
    const blobs = await Promise.all([...files].map((f) => shrinkImage(f)))
    setPhotos((p) => [...p, ...blobs])
  }

  async function save() {
    if (!household || (!body.trim() && !photos.length)) return
    setBusy(true)
    setError(null)
    const uploaded: string[] = []
    try {
      for (const blob of photos) {
        const path = `${household.id}/${recipeId}/notes/${crypto.randomUUID()}.jpg`
        const { error } = await supabase.storage.from(RECIPE_BUCKET).upload(path, blob, { contentType: 'image/jpeg' })
        if (error) throw error
        uploaded.push(path)
      }
      const { data, error } = await supabase
        .from('recipe_notes')
        .insert({ household_id: household.id, recipe_id: recipeId, body: body.trim(), made_on: madeOn || null, photo_paths: uploaded })
        .select()
        .single()
      if (error) throw error
      onAdded(data)
      setBody('')
      setPhotos([])
      setMadeOn(todayIso())
    } catch (e) {
      if (uploaded.length) await supabase.storage.from(RECIPE_BUCKET).remove(uploaded)
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2">
      <textarea
        rows={2}
        maxLength={4000}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="Jak to dopadlo? Co příště jinak…"
        className="block w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 text-base outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-600/30 dark:border-neutral-700 dark:bg-neutral-900"
      />
      {photos.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {previews.map((u, i) => (
            <div key={u} className="relative">
              <img src={u} alt="" className="size-20 rounded-xl object-cover" />
              <button
                type="button"
                aria-label="Odebrat fotku"
                onClick={() => setPhotos((p) => p.filter((_, j) => j !== i))}
                className="absolute -top-2 -right-2 flex size-7 items-center justify-center rounded-full bg-neutral-900 text-white"
              >
                <X className="size-4" />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" onClick={() => fileRef.current?.click()}>
          <Camera className="size-5" /> Fotka
        </Button>
        <input
          type="date"
          aria-label="Kdy jsme to dělali"
          value={madeOn}
          max={todayIso()}
          onChange={(e) => setMadeOn(e.target.value)}
          className="min-h-11 rounded-xl border border-neutral-300 bg-white px-2 dark:border-neutral-700 dark:bg-neutral-900"
        />
        <Button type="button" className="ml-auto" disabled={busy || (!body.trim() && !photos.length)} onClick={() => void save()}>
          {busy ? 'Ukládám…' : 'Přidat'}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            void addPhotos(e.target.files)
            e.target.value = ''
          }}
        />
      </div>
      <ErrorText>{error}</ErrorText>
    </div>
  )
}
