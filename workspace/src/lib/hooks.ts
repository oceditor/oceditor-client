import { useEffect, useState } from 'react'
import { useAppStore } from '../app/store'

export function useAssetUrl(assetId: string | undefined): string | undefined {
  const [url, setUrl] = useState<string | undefined>(undefined)
  const assetUrl = useAppStore((state) => state.assetUrl)

  useEffect(() => {
    let alive = true
    if (!assetId) {
      setUrl(undefined)
      return () => {
        alive = false
      }
    }
    assetUrl(assetId)
      .then((value) => {
        if (alive) setUrl(value)
      })
      .catch(() => {
        if (alive) setUrl(undefined)
      })
    return () => {
      alive = false
    }
  }, [assetId, assetUrl])

  return url
}
