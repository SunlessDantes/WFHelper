<script lang="ts">
  import { tick } from "svelte";
  import { tr } from "../lib/i18n.js";
  import {
    getSearchQuerySuggestions,
    hasStructuredSearchSyntax,
    replaceTokenAtCursor,
    type SearchQueryScope,
    type SearchSuggestion,
  } from "../lib/searchQuery.js";
  import { RELIC_SEARCH_KNOWN_KEYS, SHARED_ITEM_SEARCH_ADAPTER } from "../lib/searchAdapters.js";

  interface Props {
    value: string;
    placeholder?: string;
    class?: string;
    queryScope?: SearchQueryScope;
    onValueChange?: (value: string) => void;
  }

  let {
    value = $bindable(),
    placeholder = $tr("common.searchPlaceholder"),
    class: extraClass = "",
    queryScope,
    onValueChange,
  }: Props = $props();

  let inputEl: HTMLInputElement | undefined = $state();
  let focused = $state(false);
  let cursor = $state(0);
  let activeSuggestion = $state(0);
  let userNavigated = $state(false);
  let dismissedForValue: string | null = $state(null);

  const knownKeys = $derived(
    queryScope === "relics" ? RELIC_SEARCH_KNOWN_KEYS : SHARED_ITEM_SEARCH_ADAPTER.knownKeys,
  );
  const queryActive = $derived(Boolean(queryScope) && hasStructuredSearchSyntax(value, knownKeys));
  const suggestions = $derived.by((): SearchSuggestion[] => {
    if (!queryScope || !focused || dismissedForValue === value) return [];
    return getSearchQuerySuggestions(value, cursor, queryScope);
  });

  $effect(() => {
    if (activeSuggestion >= suggestions.length) activeSuggestion = 0;
  });

  function syncCursor(): void {
    cursor = inputEl?.selectionStart ?? value.length;
  }

  function handleInput(): void {
    dismissedForValue = null;
    userNavigated = false;
    activeSuggestion = 0;
    syncCursor();
    onValueChange?.(value);
  }

  function clear(): void {
    value = "";
    cursor = 0;
    dismissedForValue = null;
    userNavigated = false;
    activeSuggestion = 0;
    onValueChange?.("");
    inputEl?.focus();
  }

  async function applySuggestion(insert: string): Promise<void> {
    const updated = replaceTokenAtCursor(value, cursor, insert);
    value = updated.value;
    cursor = updated.cursor;
    dismissedForValue = null;
    userNavigated = false;
    activeSuggestion = 0;
    onValueChange?.(value);
    await tick();
    inputEl?.focus();
    inputEl?.setSelectionRange(cursor, cursor);
  }

  function currentTokenHasColon(): boolean {
    const safeCursor = Math.max(0, Math.min(cursor, value.length));
    let start = safeCursor;
    while (start > 0 && !/[\s(|&]/.test(value[start - 1])) start -= 1;
    let end = safeCursor;
    while (end < value.length && !/[\s)|&]/.test(value[end])) end += 1;
    return value.slice(start, end).includes(":");
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (suggestions.length === 0) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      userNavigated = true;
      activeSuggestion = (activeSuggestion + 1) % suggestions.length;
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      userNavigated = true;
      activeSuggestion = (activeSuggestion - 1 + suggestions.length) % suggestions.length;
      return;
    }
    if (
      event.key === "Tab" ||
      (event.key === "Enter" && (userNavigated || currentTokenHasColon()))
    ) {
      const picked = suggestions[activeSuggestion];
      if (picked) {
        event.preventDefault();
        void applySuggestion(picked.insert);
        return;
      }
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismissedForValue = value;
      userNavigated = false;
    }
  }

  function handleBlur(): void {
    focused = false;
    userNavigated = false;
  }
</script>

<div class="search-box {extraClass}" class:search-box-query-active={queryActive}>
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
    <circle cx="11" cy="11" r="7" />
    <line x1="21" y1="21" x2="16.65" y2="16.65" />
  </svg>
  <input
    type="text"
    bind:this={inputEl}
    bind:value
    {placeholder}
    oninput={handleInput}
    onfocus={() => {
      focused = true;
      syncCursor();
    }}
    onblur={handleBlur}
    onclick={syncCursor}
    onkeyup={(event) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") syncCursor();
    }}
    onkeydown={handleKeydown}
    data-search-focus
  />
  {#if value}
    <div class="search-box-actions">
      <button
        type="button"
        class="search-box-clear"
        aria-label={$tr("common.clearSearch")}
        onclick={clear}>&times;</button
      >
    </div>
  {/if}

  {#if suggestions.length > 0}
    <ul class="search-box-popover" role="listbox" data-search-suggestions>
      {#each suggestions as suggestion, index (suggestion.insert)}
        <li>
          <button
            type="button"
            class="search-box-suggestion"
            class:active={index === activeSuggestion}
            role="option"
            aria-selected={index === activeSuggestion}
            onmousedown={(event) => {
              event.preventDefault();
              void applySuggestion(suggestion.insert);
            }}
          >
            <span class="search-box-suggestion-label">{suggestion.label}</span>
            <span class="search-box-suggestion-desc">{suggestion.description}</span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</div>
