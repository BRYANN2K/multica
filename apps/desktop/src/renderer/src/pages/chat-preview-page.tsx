import { useParams, useSearchParams } from "react-router-dom";
import { ChatPreviewPage } from "@multica/views/chat/preview";
import { ErrorBoundary } from "@multica/ui/components/common/error-boundary";

export function ChatPreviewRoute() {
  const { sessionId, messageId, previewKey } = useParams();
  const [searchParams] = useSearchParams();
  if (!sessionId || !messageId || !previewKey) return null;
  return (
    <ErrorBoundary resetKeys={[messageId, previewKey]}>
      <ChatPreviewPage
        key={`${messageId}:${previewKey}`}
        sessionId={sessionId}
        messageId={messageId}
        previewKey={previewKey}
        title={searchParams.get("name") ?? undefined}
      />
    </ErrorBoundary>
  );
}
