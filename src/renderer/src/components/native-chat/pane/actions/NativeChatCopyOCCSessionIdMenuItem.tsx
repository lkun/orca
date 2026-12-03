import { Copy } from 'lucide-react'
import { toast } from 'sonner'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'

export type CopyOCCIdMenuItemCopy = {
  label: string
  tooltip: string
  copied: string
  failed: string
}

// Module level: React Compiler can't lower try/catch/finally inside a component.
async function copyOCCId(
  resolveOCCSessionId: () => Promise<string | null>,
  copy: CopyOCCIdMenuItemCopy,
  onSettled: (() => void) | undefined
): Promise<void> {
  try {
    const occSessionId = await resolveOCCSessionId()
    if (occSessionId) {
      await window.api.ui.writeClipboardText(occSessionId)
      toast.success(copy.copied)
    } else {
      toast.error(copy.failed)
    }
  } catch {
    toast.error(copy.failed)
  } finally {
    onSettled?.()
  }
}

/** Copies an OCC id the host resolves at click, `occ_session_id:<id>`; null resolves as a failure. */
export function CopyOCCIdMenuItem({
  resolveOCCSessionId,
  copy,
  onSettled
}: {
  resolveOCCSessionId: () => Promise<string | null>
  copy: CopyOCCIdMenuItemCopy
  onSettled?: () => void
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <DropdownMenuItem onSelect={() => void copyOCCId(resolveOCCSessionId, copy, onSettled)}>
          <Copy />
          {copy.label}
        </DropdownMenuItem>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8} className="max-w-[220px]">
        {copy.tooltip}
      </TooltipContent>
    </Tooltip>
  )
}

/** Copies the chat's OCC session ID from the host: `occ_session_id:<root>`, which `/clear` keeps. */
export function NativeChatCopyOCCSessionIdMenuItem({
  resolveOCCSessionId
}: {
  resolveOCCSessionId: () => Promise<string | null>
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <CopyOCCIdMenuItem
      resolveOCCSessionId={resolveOCCSessionId}
      copy={{
        label: t('components.native-chat.contextMenu.copyOCCSessionId', 'Copy OCC Session ID'),
        tooltip: t(
          'components.native-chat.contextMenu.occSessionIdTooltip',
          "OCC's ID for this chat, separate from the agent CLI's own session ID. Agents use it to refer to each other through OCC."
        ),
        copied: t(
          'components.native-chat.contextMenu.occSessionIdCopied',
          'OCC session ID copied'
        ),
        failed: t(
          'components.native-chat.contextMenu.occSessionIdCopyFailed',
          'Unable to copy OCC session ID'
        )
      }}
    />
  )
}
