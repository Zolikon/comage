# Status line

Part of [CoMage](../README.md). The line under the prompt about a running [ReWriter](rewriter.md).

While a review UI that a session opened is running, ReWriter says so under that session's prompt, one line
per document:

```
Review in progress: [ReWriter] has auth.md opened (round 2) | [Close ReWriter]
```

The two bracketed parts are links. `[ReWriter]` opens the review in the browser. `[Close ReWriter]` opens
it with the [**Close ReWriter**](rewriter.md#review-rounds) question already up, so that nothing is shut
by a stray click. The line goes away when the server stops, and a session with no review UI shows
nothing. `rewriter running` prints the same list with the addresses, and `rewriter close <doc>` closes one
from the command line. Terminal only for now; in a terminal that draws no links, each link is followed by
its address.
