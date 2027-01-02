# Sorted runs

Imagine printing the contents of a dictionary. Each page has a first word and a last word. Knowing those two words is often enough to skip the page altogether.

## Writing pages

Sort the keys in memory. Fill pages from left to right, then store the first key on each page in a [small index](Indexing.md).

## Reading pages

To find a word, start at the last page whose first word comes before or matches it. A single lookup in the index saves us from turning hundreds of pages.
