# shortlink

A URL shortener you can run yourself. Turn a long address into `go.example.com/tech-night`, let it end on a date or after a number of openings, and see how many people followed it, on which days, from where and on what. It counts people without keeping anyone's IP address.

It's TypeScript on Node 22 with an SQLite file, and it uses nothing but what comes with Node: there isn't a single package to install to run it.

![The dashboard, with clicks per day for one link](docs/dashboard.png)

## Try it

You need Node 22.18 or newer.

```bash
npm run -s shortlink demo          # made-up links and a month of clicks, if you'd like some
npm run -s shortlink key add me    # prints a key, once
npm start
```

Open http://localhost:8090 and sign in with the key. The API takes the same key:

```bash
curl localhost:8090/api/links -H "Authorization: Bearer $KEY" \
  -d '{"url": "https://example.com/events/tech-night-2027", "alias": "tech-night", "expires": "2027-02-01T18:00:00+03:00"}'
```

```json
{"code":"tech-night","short":"http://localhost:8090/tech-night","url":"https://example.com/events/tech-night-2027",
 "title":"","active":true,"expires":"2027-02-01T15:00:00.000Z","maxOpens":null,"clicks":0,"state":"open", ...}
```

## The API

| | |
| --- | --- |
| `POST /api/links` | `url`, and if you like `alias`, `title`, `expires`, `maxOpens` |
| `GET /api/links?search=&limit=&after=` | newest first; `after` is the last code of the page before |
| `GET`, `PATCH`, `DELETE /api/links/{code}` | `PATCH` can also set `active` to turn a link off |
| `GET /api/links/{code}/stats?days=30` | clicks and visitors by day, referring sites, devices, browsers |
| `GET /api/links/{code}/clicks.csv` | every click |

Anyone can put a `+` after a short link to see where it leads before following it.

## Choices worth knowing about

- **Codes** are seven letters and digits, never `i`, `l`, `o`, `0` or `1`, and capitals don't matter. People copy short links from posters.
- **Redirects** are 302 and marked as not to be stored. A browser remembers a 301 and skips the server next time, so those clicks would be missing.
- **Limited links** count and check in one SQL statement, so the last opening can't go to two people. Chat apps that fetch a preview get a page that says it's a limited link: they don't use it up, and they don't get the address.
- **Bots** are recognised by what they call themselves and left out of the figures, with their number shown beside. One that pretends to be a browser is counted as a person.
- **Visitors** are counted with a hash of the IP address, the browser and a random value that's replaced every midnight. Within a day the same person counts once. After that the random value is gone, and nobody can tell whether Tuesday's visitor came back on Wednesday. Of the page a visitor came from, only the site is kept.
- **Addresses** have to be http or https, can't hold a password, and can't point back at the shortener.
- **Keys** are stored as hashes. Everyone with a key can see and change every link.

It doesn't check whether an address is harmful. Only people with a key can make links, so give keys to people you trust.

## Speed

`ci/speed.ts` follows one link 20,000 times over 50 connections and checks that all 20,000 were counted. In a small cloud container, with the test program sharing the processor, it did about 5,400 redirects a second, half of them in under 8 ms.

## Settings

| Variable | Usual value | |
| --- | --- | --- |
| `PORT` | `8090` | |
| `BASE_URL` | `http://localhost:8090` | where the short links live |
| `DATABASE` | `shortlink.db` | |
| `ZONE` | `Africa/Nairobi` | where days start and end |
| `TRUST_PROXY` | off | set to `1` behind a proxy that adds `X-Forwarded-For` |

Put it behind a proxy with HTTPS before using it on the internet.

## Tests

```bash
npm install     # only for TypeScript itself
npm run check
npm test
```

CI also runs the real program: it makes a key, shortens an address, follows it, restarts, and checks that nothing was lost.

Node still calls its SQLite module experimental. The npm scripts hide that warning.

## Licence

MIT
