# Music shortlist

Six Mixkit tracks, downloaded by `studio/setup.sh` into `~/walkthroughs/.tracks/`. Their tempo, grid, phrases and
drop live in `studio/tracks.json` (measured by `analyze.py`); this page holds what a person decides with: the mood,
what each suits, and the licence. Pick one; [phases/studio.md](../phases/studio.md) builds the bed from it.

Nobody has listened to these for the shortlist: the moods below come from Mixkit's genre and title and from the
measured shape (where the energy builds and drops). The operator hears the bed with the film at hand-over; a note
like "the music loops oddly at 0:20" means another track or another drop bar.

| Track (id) | Artist | Mood | Use it for |
|---|---|---|---|
| Rising Forest (`rising-forest`) | Diego Nava | warm house, steady kick, a quiet breakdown before a full drop | the default: a launch film with one clear payoff |
| What About Action? (`what-about-action`) | Diego Nava | bright dance-pop, even energy, a long breakdown then a strong drop | an upbeat launch where the payoff comes late |
| Getting Older (`getting-older`) | Diego Nava | mellow house, a soft build into its drop | a calmer launch film with a gentle payoff |
| Talent in the Air (`talent-in-the-air`) | Diego Nava | light house, very even, a mild drop | a film that needs a bed more than a moment; every phrase repeats cleanly |
| It's Love (`it-s-love`) | Michael Ramir C. | slower corporate pop, a quiet intro and an early lift | a short film whose payoff comes early |
| Winter Breeze (`winter-breeze`) | Arulo | cool house, a lift early and a bigger drop much later | a longer film (the drop sits far into the track) |

The id is what `build_music.py --track` takes.

Every track sits on one 8-bar grid: its music lifts on the bar where its phrases put the drop. `analyze.py` refuses
a track that does not, because a bed cut on its phrases would land the payoff before or after the lift. A new track goes through `analyze.py` and into `studio/tracks.json`, a
studio change.

## Licence

All six are under the **Mixkit Stock Music Free License** (https://mixkit.co/license/#musicFree). Read on mixkit.co,
21 Oct 2026, word for word:

> Items under the Mixkit Stock Music Free License can be used in your commercial and non-commercial projects for free.
>
> You're permitted to download, copy, modify, distribute and publicly perform the Music Items on any web or social
> media platform, including internet-based video on demand services, podcasts and advertisements.
>
> You're not allowed to use them in CDs or DVDs, video games or tv or radio broadcast. You're also not allowed to remix
> them (or incorporate in a music-only track), claim them as your own or register them on any rights management
> service.
>
> There are some important limits to these rights, described in our User Terms.
>
> \* If you receive a claim, please forward the details to team@mixkit.co for assistance.

The licence page lists as allowed: podcasts, social media video posts, online marketing ads, educational purposes and
YouTube videos (the asterisk above). It lists as not allowed: CDs and DVDs, TV and radio broadcasts, and video games.

What that means for these films:

- A launch film on an internal channel, LinkedIn, YouTube or a website is allowed, including as an ad.
- Cutting phrases for the bed is modifying the music inside a video, which is allowed; the bed is never published as
  music on its own, which would be the music-only use the licence forbids.
- A film for TV, radio or a conference DVD needs another licence.
- If a platform flags the music with a rights claim, forward the details to team@mixkit.co.
