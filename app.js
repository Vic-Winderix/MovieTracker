// ─── TMDB API ───────────────────────────────────────────────
const TMDB_API_KEY = '40ab55d4a197175f517112d5bb63328e'; // User must supply their own key
const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMG = 'https://image.tmdb.org/t/p';
const POSTER_SIZE = '/w342';
const BACKDROP_SIZE = '/w780';
const POSTER_PLACEHOLDER = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="342" height="513" fill="%231c2128">' +
    '<rect width="342" height="513"/>' +
    '<text x="171" y="270" text-anchor="middle" fill="%23484f58" font-size="18" font-family="sans-serif">No Poster</text></svg>'
);

// ─── Local Storage Helpers ──────────────────────────────────
function loadData(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch { return fallback; }
}

function saveData(key, data) {
    localStorage.setItem(key, JSON.stringify(data));
}

// ─── State ──────────────────────────────────────────────────
let watchedMovies = loadData('mt_watched', {});   // { [id]: { movie, rating, watchedAt } }
let movieLists = loadData('mt_lists', []);          // [ { id, name, desc, movies: [movie] } ]
let currentMovie = null;
let searchTimeout = null;

// Series state (separate storage keys)
let watchedSeries = loadData('mt_watched_series', {});  // { [id]: { series, rating, watchedAt, status, currentSeason, currentEpisode } }
let seriesLists = loadData('mt_series_lists', []);       // [ { id, name, desc, series: [series] } ]
let currentSeries = null;
let currentSeriesDetails = null; // Full details from /tv/{id}

// Media mode
let mediaMode = 'movie'; // 'movie' or 'series'

// ─── API Helpers ────────────────────────────────────────────
function checkApiKey() {
    if (!TMDB_API_KEY) {
        document.getElementById('trending-grid').innerHTML =
            '<p style="grid-column:1/-1;text-align:center;color:var(--text-secondary);padding:40px 0;">' +
            'Please add your TMDB API key in <code>app.js</code> (line 3).<br>' +
            'Get a free key at <a href="https://www.themoviedb.org/settings/api" target="_blank" style="color:var(--accent)">themoviedb.org/settings/api</a></p>';
        return false;
    }
    return true;
}

async function tmdbFetch(endpoint, params = {}) {
    if (!TMDB_API_KEY) return null;
    const url = new URL(`${TMDB_BASE}${endpoint}`);
    url.searchParams.set('api_key', TMDB_API_KEY);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const res = await fetch(url);
    if (!res.ok) return null;
    return res.json();
}

function posterUrl(path) {
    return path ? `${TMDB_IMG}${POSTER_SIZE}${path}` : POSTER_PLACEHOLDER;
}

function backdropUrl(path) {
    return path ? `${TMDB_IMG}${BACKDROP_SIZE}${path}` : '';
}

// ─── Render Helpers ─────────────────────────────────────────
function createMovieTile(movie) {
    const tile = document.createElement('div');
    tile.className = 'movie-tile';
    tile.dataset.id = movie.id;

    const watched = watchedMovies[movie.id];
    let badges = '';
    if (watched) {
        badges += '<span class="badge badge-watched">Watched</span>';
        if (watched.rating) {
            badges += `<span class="badge badge-rating">${'★'.repeat(watched.rating)}</span>`;
        }
    }

    const year = (movie.release_date || '').substring(0, 4);

    tile.innerHTML = `
        <div class="movie-tile-badges">${badges}</div>
        <img src="${posterUrl(movie.poster_path)}" alt="${escapeHtml(movie.title)}" loading="lazy">
        <div class="movie-tile-info">
            <div class="movie-tile-title" title="${escapeHtml(movie.title)}">${escapeHtml(movie.title)}</div>
            <div class="movie-tile-year">${year}</div>
        </div>
    `;

    tile.addEventListener('click', () => openMovieModal(movie));
    return tile;
}

function createSeriesTile(series) {
    const tile = document.createElement('div');
    tile.className = 'movie-tile';
    tile.dataset.id = series.id;

    const tracked = watchedSeries[series.id];
    let badges = '';
    let progressBarHtml = '';
    if (tracked) {
        const statusLabels = {
            'watching': 'Watching',
            'completed': 'Completed',
            'plan-to-watch': 'Plan to Watch',
            'on-hold': 'On Hold',
            'dropped': 'Dropped'
        };
        const statusClasses = {
            'watching': 'badge-watching',
            'completed': 'badge-watched',
            'plan-to-watch': 'badge-plan',
            'on-hold': 'badge-onhold',
            'dropped': 'badge-dropped'
        };
        const status = tracked.status || 'watching';
        badges += `<span class="badge ${statusClasses[status]}">${statusLabels[status]}</span>`;

        const avgRating = getAverageRating(tracked);
        if (avgRating > 0) {
            badges += `<span class="badge badge-rating">★ ${avgRating.toFixed(1)}</span>`;
        }
        if (status === 'watching' && tracked.currentSeason) {
            badges += `<span class="badge badge-progress">S${tracked.currentSeason}E${tracked.currentEpisode || 1}</span>`;
        }

        // Progress bar
        const progress = calculateProgress(tracked);
        if (progress) {
            progressBarHtml = `
                <div class="tile-progress">
                    <div class="tile-progress-bar">
                        <div class="tile-progress-fill" style="width:${progress.percentage}%"></div>
                    </div>
                    <div class="tile-progress-text">${progress.watched}/${progress.total} eps</div>
                </div>
            `;
        }
    }

    const year = (series.first_air_date || '').substring(0, 4);

    tile.innerHTML = `
        <div class="movie-tile-badges">${badges}</div>
        <img src="${posterUrl(series.poster_path)}" alt="${escapeHtml(series.name)}" loading="lazy">
        <div class="movie-tile-info">
            <div class="movie-tile-title" title="${escapeHtml(series.name)}">${escapeHtml(series.name)}</div>
            <div class="movie-tile-year">${year}</div>
            ${progressBarHtml}
        </div>
    `;

    tile.addEventListener('click', () => openSeriesModal(series));
    return tile;
}

function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str || '';
    return div.innerHTML;
}

// ─── Series Helpers ─────────────────────────────────────────
function extractSeasonsInfo(details) {
    if (!details || !details.seasons) return [];
    return details.seasons
        .filter(s => s.season_number > 0)
        .map(s => ({ season_number: s.season_number, episode_count: s.episode_count }));
}

function calculateProgress(tracked) {
    if (!tracked.seasonsInfo || tracked.seasonsInfo.length === 0) return null;
    const totalEpisodes = tracked.seasonsInfo.reduce((sum, s) => sum + s.episode_count, 0);
    if (totalEpisodes === 0) return null;

    let watchedEpisodes = 0;
    if (tracked.status === 'completed') {
        watchedEpisodes = totalEpisodes;
    } else if (tracked.status !== 'plan-to-watch') {
        for (const season of tracked.seasonsInfo) {
            if (season.season_number < tracked.currentSeason) {
                watchedEpisodes += season.episode_count;
            } else if (season.season_number === tracked.currentSeason) {
                watchedEpisodes += Math.min(tracked.currentEpisode || 0, season.episode_count);
            }
        }
    }

    return {
        watched: watchedEpisodes,
        total: totalEpisodes,
        percentage: Math.round(watchedEpisodes / totalEpisodes * 100)
    };
}

function getAverageRating(tracked) {
    if (tracked.seasonRatings) {
        const ratings = Object.values(tracked.seasonRatings).filter(r => r > 0);
        if (ratings.length > 0) {
            return ratings.reduce((sum, r) => sum + r, 0) / ratings.length;
        }
    }
    return tracked.rating || 0;
}

// ─── Media Mode Toggle ─────────────────────────────────────
const mediaToggleBtns = document.querySelectorAll('.media-toggle-btn');

mediaToggleBtns.forEach(btn => {
    btn.addEventListener('click', () => {
        const newMode = btn.dataset.mode;
        if (newMode === mediaMode) return;

        mediaMode = newMode;
        mediaToggleBtns.forEach(b => b.classList.toggle('active', b.dataset.mode === mediaMode));

        // Update search placeholder
        document.getElementById('search-input').placeholder = mediaMode === 'series'
            ? 'Search for series...'
            : 'Search for movies...';

        // Update nav label for "Watched"
        const watchedBtn = document.querySelector('.nav-btn[data-view="watched"]');
        watchedBtn.textContent = mediaMode === 'series' ? 'Tracking' : 'Watched';

        // Show/hide series-only nav buttons
        document.querySelectorAll('.nav-btn-series-only').forEach(b => {
            b.classList.toggle('hidden', mediaMode !== 'series');
        });

        // If switching to movie mode while on a series-only tab, redirect to discover
        const activeNav = document.querySelector('.nav-btn.active');
        if (mediaMode === 'movie' && activeNav && activeNav.classList.contains('nav-btn-series-only')) {
            const discoverBtn = document.querySelector('.nav-btn[data-view="discover"]');
            navButtons.forEach(b => b.classList.remove('active'));
            discoverBtn.classList.add('active');
        }

        // Switch to appropriate view
        switchToCurrentView();
    });
});

function switchToCurrentView() {
    const activeNav = document.querySelector('.nav-btn.active');
    const target = activeNav ? activeNav.dataset.view : 'discover';

    // Hide all views
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));

    // Show the correct view
    const viewId = mediaMode === 'series' ? `view-series-${target}` : `view-${target}`;
    const view = document.getElementById(viewId);
    if (view) {
        view.classList.add('active');
        refreshView(target);
    }
}

// ─── Trending / Discover ────────────────────────────────────
async function loadTrending() {
    if (!checkApiKey()) return;
    const data = await tmdbFetch('/trending/movie/week');
    if (!data) return;
    const grid = document.getElementById('trending-grid');
    grid.innerHTML = '';
    data.results.forEach(movie => grid.appendChild(createMovieTile(movie)));
}

async function loadTrendingSeries() {
    if (!checkApiKey()) return;
    const data = await tmdbFetch('/trending/tv/week');
    if (!data) return;
    const grid = document.getElementById('series-trending-grid');
    grid.innerHTML = '';
    data.results.forEach(series => grid.appendChild(createSeriesTile(series)));
}

// ─── Search ─────────────────────────────────────────────────
const searchInput = document.getElementById('search-input');
const searchDropdown = document.getElementById('search-results-dropdown');

searchInput.addEventListener('input', () => {
    clearTimeout(searchTimeout);
    const query = searchInput.value.trim();
    if (query.length < 2) {
        searchDropdown.classList.add('hidden');
        return;
    }
    searchTimeout = setTimeout(() => {
        if (mediaMode === 'series') searchSeries(query);
        else searchMovies(query);
    }, 350);
});

searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        searchDropdown.classList.add('hidden');
        searchInput.blur();
    }
});

document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-container')) {
        searchDropdown.classList.add('hidden');
    }
});

async function searchMovies(query) {
    const data = await tmdbFetch('/search/movie', { query, include_adult: 'false' });
    if (!data || !data.results.length) {
        searchDropdown.innerHTML = '<div class="search-item"><span style="color:var(--text-secondary)">No results found</span></div>';
        searchDropdown.classList.remove('hidden');
        return;
    }

    searchDropdown.innerHTML = '';
    data.results.slice(0, 8).forEach(movie => {
        const item = document.createElement('div');
        item.className = 'search-item';
        const year = (movie.release_date || '').substring(0, 4);
        item.innerHTML = `
            <img src="${posterUrl(movie.poster_path)}" alt="">
            <div class="search-item-info">
                <div class="search-item-title">${escapeHtml(movie.title)}</div>
                <div class="search-item-year">${year}</div>
            </div>
        `;
        item.addEventListener('click', () => {
            searchDropdown.classList.add('hidden');
            searchInput.value = '';
            openMovieModal(movie);
        });
        searchDropdown.appendChild(item);
    });
    searchDropdown.classList.remove('hidden');
}

async function searchSeries(query) {
    const data = await tmdbFetch('/search/tv', { query, include_adult: 'false' });
    if (!data || !data.results.length) {
        searchDropdown.innerHTML = '<div class="search-item"><span style="color:var(--text-secondary)">No results found</span></div>';
        searchDropdown.classList.remove('hidden');
        return;
    }

    searchDropdown.innerHTML = '';
    data.results.slice(0, 8).forEach(series => {
        const item = document.createElement('div');
        item.className = 'search-item';
        const year = (series.first_air_date || '').substring(0, 4);
        item.innerHTML = `
            <img src="${posterUrl(series.poster_path)}" alt="">
            <div class="search-item-info">
                <div class="search-item-title">${escapeHtml(series.name)}</div>
                <div class="search-item-year">${year}</div>
            </div>
        `;
        item.addEventListener('click', () => {
            searchDropdown.classList.add('hidden');
            searchInput.value = '';
            openSeriesModal(series);
        });
        searchDropdown.appendChild(item);
    });
    searchDropdown.classList.remove('hidden');
}

// ─── Movie Detail Modal ─────────────────────────────────────
const movieModal = document.getElementById('movie-modal');

function openMovieModal(movie) {
    currentMovie = movie;

    const backdrop = document.getElementById('modal-backdrop');
    const bUrl = backdropUrl(movie.backdrop_path);
    if (bUrl) {
        backdrop.src = bUrl;
        backdrop.parentElement.style.display = 'block';
    } else {
        backdrop.parentElement.style.display = 'none';
    }

    document.getElementById('modal-poster').src = posterUrl(movie.poster_path);
    document.getElementById('modal-title').textContent = movie.title;

    const year = (movie.release_date || '').substring(0, 4);
    const genres = (movie.genre_ids || []).map(id => genreMap[id]).filter(Boolean).join(', ');
    document.getElementById('modal-meta').textContent = [year, genres].filter(Boolean).join(' · ');

    const tmdbRating = movie.vote_average ? `TMDB: ${movie.vote_average.toFixed(1)}/10` : '';
    document.getElementById('modal-tmdb-rating').textContent = tmdbRating;

    document.getElementById('modal-overview').textContent = movie.overview || 'No overview available.';

    // Watched state
    const watched = watchedMovies[movie.id];
    const watchedBtn = document.getElementById('modal-watched-btn');
    if (watched) {
        watchedBtn.classList.add('active');
        watchedBtn.innerHTML = '<span class="icon">&#10003;</span> Watched';
    } else {
        watchedBtn.classList.remove('active');
        watchedBtn.innerHTML = '<span class="icon">&#128065;</span> Mark as Watched';
    }

    // Rating
    const rating = watched ? watched.rating || 0 : 0;
    updateStars(rating);

    // List picker
    document.getElementById('list-picker').classList.add('hidden');

    movieModal.classList.remove('hidden');
}

function closeMovieModal() {
    movieModal.classList.add('hidden');
    currentMovie = null;
}

movieModal.querySelector('.modal-overlay').addEventListener('click', closeMovieModal);
movieModal.querySelector('.modal-close').addEventListener('click', closeMovieModal);

// ─── Watched Toggle ─────────────────────────────────────────
document.getElementById('modal-watched-btn').addEventListener('click', () => {
    if (!currentMovie) return;
    const id = currentMovie.id;

    if (watchedMovies[id]) {
        delete watchedMovies[id];
    } else {
        watchedMovies[id] = {
            movie: {
                id: currentMovie.id,
                title: currentMovie.title,
                poster_path: currentMovie.poster_path,
                backdrop_path: currentMovie.backdrop_path,
                release_date: currentMovie.release_date,
                vote_average: currentMovie.vote_average,
                overview: currentMovie.overview,
                genre_ids: currentMovie.genre_ids
            },
            rating: 0,
            watchedAt: Date.now()
        };
    }

    saveData('mt_watched', watchedMovies);
    openMovieModal(currentMovie); // Refresh modal state
    refreshCurrentView();
});

// ─── Rating ─────────────────────────────────────────────────
const starsContainer = document.getElementById('modal-rating');

starsContainer.addEventListener('click', (e) => {
    const star = e.target.closest('.star');
    if (!star || !currentMovie) return;

    const value = parseInt(star.dataset.value);
    const id = currentMovie.id;

    // Ensure movie is marked as watched when rated
    if (!watchedMovies[id]) {
        watchedMovies[id] = {
            movie: {
                id: currentMovie.id,
                title: currentMovie.title,
                poster_path: currentMovie.poster_path,
                backdrop_path: currentMovie.backdrop_path,
                release_date: currentMovie.release_date,
                vote_average: currentMovie.vote_average,
                overview: currentMovie.overview,
                genre_ids: currentMovie.genre_ids
            },
            rating: 0,
            watchedAt: Date.now()
        };
    }

    // Toggle off if clicking same rating
    const currentRating = watchedMovies[id].rating;
    watchedMovies[id].rating = currentRating === value ? 0 : value;

    saveData('mt_watched', watchedMovies);
    openMovieModal(currentMovie);
    refreshCurrentView();
});

starsContainer.addEventListener('mouseover', (e) => {
    const star = e.target.closest('.star');
    if (!star) return;
    const value = parseInt(star.dataset.value);
    starsContainer.querySelectorAll('.star').forEach(s => {
        s.classList.toggle('hovered', parseInt(s.dataset.value) <= value);
    });
});

starsContainer.addEventListener('mouseout', () => {
    starsContainer.querySelectorAll('.star').forEach(s => s.classList.remove('hovered'));
});

function updateStars(rating) {
    starsContainer.querySelectorAll('.star').forEach(s => {
        s.classList.toggle('active', parseInt(s.dataset.value) <= rating);
    });
}

// ─── List Picker ────────────────────────────────────────────
document.getElementById('modal-add-to-list-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    const picker = document.getElementById('list-picker');
    picker.classList.toggle('hidden');
    renderListPicker();
});

document.addEventListener('click', (e) => {
    if (!e.target.closest('.list-add-container')) {
        document.getElementById('list-picker').classList.add('hidden');
        document.getElementById('series-list-picker').classList.add('hidden');
    }
});

function renderListPicker() {
    const container = document.getElementById('list-picker-items');
    if (!movieLists.length) {
        container.innerHTML = '<div class="list-picker-empty">No lists yet. Create one first!</div>';
        return;
    }

    container.innerHTML = '';
    movieLists.forEach(list => {
        const inList = list.movies.some(m => m.id === currentMovie.id);
        const item = document.createElement('div');
        item.className = `list-picker-item ${inList ? 'in-list' : ''}`;
        item.innerHTML = `
            <span>${escapeHtml(list.name)}</span>
            <span class="check">${inList ? '✓' : ''}</span>
        `;
        item.addEventListener('click', () => {
            toggleMovieInList(list.id, currentMovie);
            renderListPicker();
        });
        container.appendChild(item);
    });
}

function toggleMovieInList(listId, movie) {
    const list = movieLists.find(l => l.id === listId);
    if (!list) return;

    const idx = list.movies.findIndex(m => m.id === movie.id);
    if (idx >= 0) {
        list.movies.splice(idx, 1);
    } else {
        list.movies.push({
            id: movie.id,
            title: movie.title,
            poster_path: movie.poster_path,
            backdrop_path: movie.backdrop_path,
            release_date: movie.release_date,
            vote_average: movie.vote_average,
            overview: movie.overview,
            genre_ids: movie.genre_ids
        });
    }

    saveData('mt_lists', movieLists);
    refreshCurrentView();
}

// ─── Navigation ─────────────────────────────────────────────
const navButtons = document.querySelectorAll('.nav-btn');

navButtons.forEach(btn => {
    btn.addEventListener('click', () => {
        const target = btn.dataset.view;
        navButtons.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');

        // Hide all views
        document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));

        // Show correct view based on media mode
        const viewId = mediaMode === 'series' ? `view-series-${target}` : `view-${target}`;
        const view = document.getElementById(viewId);
        if (view) view.classList.add('active');

        refreshView(target);
    });
});

function refreshCurrentView() {
    const active = document.querySelector('.nav-btn.active');
    if (active) refreshView(active.dataset.view);
}

function refreshView(view) {
    if (mediaMode === 'movie') {
        if (view === 'discover') refreshDiscover();
        else if (view === 'watched') renderWatched();
        else if (view === 'lists') renderLists();
    } else {
        if (view === 'discover') refreshSeriesDiscover();
        else if (view === 'watched') renderSeriesWatched();
        else if (view === 'lists') renderSeriesLists();
        else if (view === 'completed') renderSeriesCompleted();
    }
}

function refreshDiscover() {
    // Re-render tiles to update badges
    const grid = document.getElementById('trending-grid');
    const tiles = grid.querySelectorAll('.movie-tile');
    if (tiles.length === 0) loadTrending();
}

function refreshSeriesDiscover() {
    const grid = document.getElementById('series-trending-grid');
    const tiles = grid.querySelectorAll('.movie-tile');
    if (tiles.length === 0) loadTrendingSeries();
}

// ─── Watched View ───────────────────────────────────────────
const watchedSort = document.getElementById('watched-sort');
watchedSort.addEventListener('change', renderWatched);

function renderWatched() {
    const grid = document.getElementById('watched-grid');
    const empty = document.getElementById('watched-empty');
    grid.innerHTML = '';

    const entries = Object.values(watchedMovies);
    if (entries.length === 0) {
        empty.classList.remove('hidden');
        return;
    }
    empty.classList.add('hidden');

    const sortBy = watchedSort.value;
    entries.sort((a, b) => {
        switch (sortBy) {
            case 'date-desc': return (b.watchedAt || 0) - (a.watchedAt || 0);
            case 'rating-desc': return (b.rating || 0) - (a.rating || 0);
            case 'rating-asc': return (a.rating || 0) - (b.rating || 0);
            case 'title-asc': return (a.movie.title || '').localeCompare(b.movie.title || '');
            default: return 0;
        }
    });

    entries.forEach(entry => grid.appendChild(createMovieTile(entry.movie)));
}

// ─── Lists View ─────────────────────────────────────────────
function renderLists() {
    const container = document.getElementById('lists-container');
    const empty = document.getElementById('lists-empty');
    container.innerHTML = '';

    if (movieLists.length === 0) {
        empty.classList.remove('hidden');
        return;
    }
    empty.classList.add('hidden');

    movieLists.forEach(list => {
        const card = document.createElement('div');
        card.className = 'list-card';
        card.innerHTML = `
            <div class="list-card-header">
                <div>
                    <h3>${escapeHtml(list.name)}</h3>
                    <div class="list-card-meta">${list.movies.length} movie${list.movies.length !== 1 ? 's' : ''}${list.desc ? ' · ' + escapeHtml(list.desc) : ''}</div>
                </div>
                <div class="list-card-actions">
                    <button class="btn-icon expand-btn" title="Expand">&#9660;</button>
                    <button class="btn-icon danger delete-list-btn" title="Delete list">&#128465;</button>
                </div>
            </div>
            <div class="list-card-movies"></div>
        `;

        const header = card.querySelector('.list-card-header');
        const expandBtn = card.querySelector('.expand-btn');

        expandBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            card.classList.toggle('expanded');
            expandBtn.innerHTML = card.classList.contains('expanded') ? '&#9650;' : '&#9660;';
            if (card.classList.contains('expanded')) renderListMovies(card, list);
        });

        header.addEventListener('click', () => {
            card.classList.toggle('expanded');
            expandBtn.innerHTML = card.classList.contains('expanded') ? '&#9650;' : '&#9660;';
            if (card.classList.contains('expanded')) renderListMovies(card, list);
        });

        card.querySelector('.delete-list-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            if (confirm(`Delete "${list.name}"?`)) {
                movieLists = movieLists.filter(l => l.id !== list.id);
                saveData('mt_lists', movieLists);
                renderLists();
            }
        });

        container.appendChild(card);
    });
}

function renderListMovies(card, list) {
    const moviesDiv = card.querySelector('.list-card-movies');
    moviesDiv.innerHTML = '';

    if (list.movies.length === 0) {
        moviesDiv.innerHTML = '<p class="list-empty-msg">No movies in this list yet.</p>';
        return;
    }

    list.movies.forEach(movie => {
        const tile = document.createElement('div');
        tile.className = 'list-movie-tile';
        tile.innerHTML = `
            <img src="${posterUrl(movie.poster_path)}" alt="${escapeHtml(movie.title)}" title="${escapeHtml(movie.title)}" loading="lazy">
            <button class="list-movie-remove" title="Remove from list">&times;</button>
        `;

        tile.querySelector('img').addEventListener('click', () => openMovieModal(movie));
        tile.querySelector('.list-movie-remove').addEventListener('click', (e) => {
            e.stopPropagation();
            toggleMovieInList(list.id, movie);
            renderListMovies(card, list);
            // Update meta text
            const meta = card.querySelector('.list-card-meta');
            const updatedList = movieLists.find(l => l.id === list.id);
            if (updatedList) {
                meta.textContent = `${updatedList.movies.length} movie${updatedList.movies.length !== 1 ? 's' : ''}${updatedList.desc ? ' · ' + escapeHtml(updatedList.desc) : ''}`;
            }
        });

        moviesDiv.appendChild(tile);
    });
}

// ─── Create List Modal ──────────────────────────────────────
const createListModal = document.getElementById('create-list-modal');

document.getElementById('create-list-btn').addEventListener('click', () => {
    createListModal.classList.remove('hidden');
    document.getElementById('new-list-name').focus();
});

createListModal.querySelector('.modal-overlay').addEventListener('click', () => createListModal.classList.add('hidden'));
createListModal.querySelector('.modal-close').addEventListener('click', () => createListModal.classList.add('hidden'));

document.getElementById('create-list-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('new-list-name').value.trim();
    if (!name) return;

    movieLists.push({
        id: Date.now().toString(),
        name,
        desc: document.getElementById('new-list-desc').value.trim(),
        movies: []
    });

    saveData('mt_lists', movieLists);
    document.getElementById('new-list-name').value = '';
    document.getElementById('new-list-desc').value = '';
    createListModal.classList.add('hidden');
    renderLists();
});

// ═══════════════════════════════════════════════════════════════
// ─── SERIES SECTION ─────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

// ─── Series Detail Modal ────────────────────────────────────
const seriesModal = document.getElementById('series-modal');

async function openSeriesModal(series) {
    currentSeries = series;
    currentSeriesDetails = null;

    const backdrop = document.getElementById('series-modal-backdrop');
    const bUrl = backdropUrl(series.backdrop_path);
    if (bUrl) {
        backdrop.src = bUrl;
        backdrop.parentElement.style.display = 'block';
    } else {
        backdrop.parentElement.style.display = 'none';
    }

    document.getElementById('series-modal-poster').src = posterUrl(series.poster_path);
    document.getElementById('series-modal-title').textContent = series.name;

    const year = (series.first_air_date || '').substring(0, 4);
    const genres = (series.genre_ids || []).map(id => tvGenreMap[id]).filter(Boolean).join(', ');
    document.getElementById('series-modal-meta').textContent = [year, genres].filter(Boolean).join(' · ');

    const tmdbRating = series.vote_average ? `TMDB: ${series.vote_average.toFixed(1)}/10` : '';
    document.getElementById('series-modal-tmdb-rating').textContent = tmdbRating;

    document.getElementById('series-modal-overview').textContent = series.overview || 'No overview available.';

    // Seasons info placeholder
    document.getElementById('series-modal-seasons-info').textContent = 'Loading details...';

    // Tracked state
    const tracked = watchedSeries[series.id];
    const trackedBtn = document.getElementById('series-modal-tracked-btn');
    if (tracked) {
        trackedBtn.classList.add('active');
        trackedBtn.innerHTML = '<span class="icon">&#10003;</span> Tracking';
    } else {
        trackedBtn.classList.remove('active');
        trackedBtn.innerHTML = '<span class="icon">&#128065;</span> Add to Tracking';
    }

    // Progress
    const progressSection = document.getElementById('series-progress-section');
    if (tracked) {
        progressSection.classList.remove('hidden');
        document.getElementById('series-status').value = tracked.status || 'watching';
        document.getElementById('series-season').value = tracked.currentSeason || 1;
        document.getElementById('series-episode').value = tracked.currentEpisode || 1;
    } else {
        progressSection.classList.add('hidden');
        document.getElementById('series-status').value = 'watching';
        document.getElementById('series-season').value = 1;
        document.getElementById('series-episode').value = 1;
    }

    // Season ratings + progress bar (will re-render after details fetch)
    renderSeasonRatings();
    document.getElementById('series-modal-progress').classList.add('hidden');

    // List picker
    document.getElementById('series-list-picker').classList.add('hidden');

    seriesModal.classList.remove('hidden');

    // Fetch full details for season/episode info
    const details = await tmdbFetch(`/tv/${series.id}`);
    if (details) {
        currentSeriesDetails = details;
        const seasonsText = `${details.number_of_seasons} season${details.number_of_seasons !== 1 ? 's' : ''} · ${details.number_of_episodes} episode${details.number_of_episodes !== 1 ? 's' : ''}`;
        const statusText = details.status ? ` · ${details.status}` : '';
        document.getElementById('series-modal-seasons-info').textContent = seasonsText + statusText;

        // Update season max
        document.getElementById('series-season').max = details.number_of_seasons || '';

        // Update episode cap for current season
        updateEpisodeCap();

        // Store seasonsInfo on tracked entry so progress bars work on tiles
        const trackedEntry = watchedSeries[series.id];
        if (trackedEntry) {
            trackedEntry.seasonsInfo = extractSeasonsInfo(details);
            trackedEntry.series.number_of_seasons = details.number_of_seasons;
            trackedEntry.series.number_of_episodes = details.number_of_episodes;
            saveData('mt_watched_series', watchedSeries);
        }

        // Render progress bar in modal
        renderModalProgressBar();

        // Re-render season ratings now that we have details
        renderSeasonRatings();

        // Update genres from full details if we didn't have genre_ids
        if ((!series.genre_ids || series.genre_ids.length === 0) && details.genres) {
            const genreText = details.genres.map(g => g.name).join(', ');
            const metaText = [year, genreText].filter(Boolean).join(' · ');
            document.getElementById('series-modal-meta').textContent = metaText;
        }
    } else {
        document.getElementById('series-modal-seasons-info').textContent = '';
    }
}

function renderModalProgressBar() {
    const container = document.getElementById('series-modal-progress');
    const fill = document.getElementById('series-modal-progress-fill');
    const text = document.getElementById('series-modal-progress-text');

    if (!currentSeries) { container.classList.add('hidden'); return; }
    const tracked = watchedSeries[currentSeries.id];
    if (!tracked) { container.classList.add('hidden'); return; }

    const progress = calculateProgress(tracked);
    if (!progress) { container.classList.add('hidden'); return; }

    container.classList.remove('hidden');
    fill.style.width = progress.percentage + '%';
    text.textContent = `${progress.watched} / ${progress.total} episodes (${progress.percentage}%)`;
}

function closeSeriesModal() {
    seriesModal.classList.add('hidden');
    currentSeries = null;
    currentSeriesDetails = null;
}

seriesModal.querySelector('.modal-overlay').addEventListener('click', closeSeriesModal);
seriesModal.querySelector('.modal-close').addEventListener('click', closeSeriesModal);

// ─── Series Tracking Toggle ─────────────────────────────────
document.getElementById('series-modal-tracked-btn').addEventListener('click', () => {
    if (!currentSeries) return;
    const id = currentSeries.id;

    if (watchedSeries[id]) {
        delete watchedSeries[id];
    } else {
        watchedSeries[id] = {
            series: {
                id: currentSeries.id,
                name: currentSeries.name,
                poster_path: currentSeries.poster_path,
                backdrop_path: currentSeries.backdrop_path,
                first_air_date: currentSeries.first_air_date,
                vote_average: currentSeries.vote_average,
                overview: currentSeries.overview,
                genre_ids: currentSeries.genre_ids,
                number_of_seasons: currentSeriesDetails ? currentSeriesDetails.number_of_seasons : null,
                number_of_episodes: currentSeriesDetails ? currentSeriesDetails.number_of_episodes : null
            },
            seasonRatings: {},
            seasonsInfo: currentSeriesDetails ? extractSeasonsInfo(currentSeriesDetails) : [],
            watchedAt: Date.now(),
            status: 'watching',
            currentSeason: 1,
            currentEpisode: 1
        };
    }

    saveData('mt_watched_series', watchedSeries);
    openSeriesModal(currentSeries);
    refreshCurrentView();
});

// ─── Series Progress Save ───────────────────────────────────
document.getElementById('series-save-progress-btn').addEventListener('click', () => {
    if (!currentSeries) return;
    const id = currentSeries.id;
    const tracked = watchedSeries[id];
    if (!tracked) return;

    tracked.status = document.getElementById('series-status').value;

    let season = parseInt(document.getElementById('series-season').value) || 1;
    let episode = parseInt(document.getElementById('series-episode').value) || 1;

    // Clamp season to max
    if (currentSeriesDetails && currentSeriesDetails.number_of_seasons) {
        season = Math.min(season, currentSeriesDetails.number_of_seasons);
    }
    // Clamp episode to max for this season
    const maxEp = getEpisodeCountForSeason(season);
    if (maxEp) {
        episode = Math.min(episode, maxEp);
    }

    tracked.currentSeason = season;
    tracked.currentEpisode = episode;
    tracked.watchedAt = Date.now();

    // Store seasonsInfo if available
    if (currentSeriesDetails) {
        tracked.seasonsInfo = extractSeasonsInfo(currentSeriesDetails);
    }

    // Update inputs to reflect clamped values
    document.getElementById('series-season').value = season;
    document.getElementById('series-episode').value = episode;

    saveData('mt_watched_series', watchedSeries);
    renderModalProgressBar();
    renderSeasonRatings();
    refreshCurrentView();
});

// ─── Per-Season Ratings ─────────────────────────────────────
function renderSeasonRatings() {
    const section = document.getElementById('series-season-ratings-section');
    const list = document.getElementById('series-season-ratings-list');
    const avgDisplay = document.getElementById('series-avg-rating-display');

    if (!currentSeries) { section.classList.add('hidden'); return; }

    const tracked = watchedSeries[currentSeries.id];
    if (!tracked || tracked.status === 'plan-to-watch') {
        section.classList.add('hidden');
        return;
    }

    section.classList.remove('hidden');
    list.innerHTML = '';

    // Determine how many seasons to show ratings for
    let maxSeason;
    if (tracked.status === 'completed') {
        // Show all seasons
        const totalFromInfo = tracked.seasonsInfo ? tracked.seasonsInfo.length : 0;
        const totalFromDetails = currentSeriesDetails ? currentSeriesDetails.number_of_seasons : 0;
        maxSeason = Math.max(totalFromInfo, totalFromDetails, tracked.currentSeason || 1);
    } else {
        maxSeason = tracked.currentSeason || 1;
    }

    const seasonRatings = tracked.seasonRatings || {};

    for (let s = 1; s <= maxSeason; s++) {
        const rating = seasonRatings[s] || 0;
        const row = document.createElement('div');
        row.className = 'season-rating-row';
        row.dataset.season = s;

        let starsHtml = '';
        for (let v = 1; v <= 5; v++) {
            starsHtml += `<span class="star ${v <= rating ? 'active' : ''}" data-value="${v}">&#9733;</span>`;
        }

        row.innerHTML = `
            <span class="season-label">Season ${s}</span>
            <div class="star-rating star-rating-sm">${starsHtml}</div>
        `;
        list.appendChild(row);
    }

    // Update average display
    const avg = getAverageRating(tracked);
    if (avg > 0) {
        avgDisplay.textContent = `★ ${avg.toFixed(1)} average`;
    } else {
        avgDisplay.textContent = '';
    }
}

// Event delegation for season rating clicks
const seasonRatingsList = document.getElementById('series-season-ratings-list');

seasonRatingsList.addEventListener('click', (e) => {
    const star = e.target.closest('.star');
    if (!star || !currentSeries) return;

    const row = star.closest('.season-rating-row');
    const season = parseInt(row.dataset.season);
    const value = parseInt(star.dataset.value);
    const id = currentSeries.id;

    // Auto-track if not already tracked
    if (!watchedSeries[id]) {
        watchedSeries[id] = {
            series: {
                id: currentSeries.id,
                name: currentSeries.name,
                poster_path: currentSeries.poster_path,
                backdrop_path: currentSeries.backdrop_path,
                first_air_date: currentSeries.first_air_date,
                vote_average: currentSeries.vote_average,
                overview: currentSeries.overview,
                genre_ids: currentSeries.genre_ids,
                number_of_seasons: currentSeriesDetails ? currentSeriesDetails.number_of_seasons : null,
                number_of_episodes: currentSeriesDetails ? currentSeriesDetails.number_of_episodes : null
            },
            seasonRatings: {},
            seasonsInfo: currentSeriesDetails ? extractSeasonsInfo(currentSeriesDetails) : [],
            watchedAt: Date.now(),
            status: 'watching',
            currentSeason: season,
            currentEpisode: 1
        };
    }

    if (!watchedSeries[id].seasonRatings) {
        watchedSeries[id].seasonRatings = {};
    }

    // Toggle off if clicking same rating
    const currentRating = watchedSeries[id].seasonRatings[season] || 0;
    watchedSeries[id].seasonRatings[season] = currentRating === value ? 0 : value;

    saveData('mt_watched_series', watchedSeries);
    renderSeasonRatings();
    renderModalProgressBar();
    refreshCurrentView();
});

// Hover effects for season rating stars
seasonRatingsList.addEventListener('mouseover', (e) => {
    const star = e.target.closest('.star');
    if (!star) return;
    const row = star.closest('.season-rating-row');
    const value = parseInt(star.dataset.value);
    row.querySelectorAll('.star').forEach(s => {
        s.classList.toggle('hovered', parseInt(s.dataset.value) <= value);
    });
});

seasonRatingsList.addEventListener('mouseout', (e) => {
    const row = e.target.closest('.season-rating-row');
    if (row) {
        row.querySelectorAll('.star').forEach(s => s.classList.remove('hovered'));
    }
});

// ─── Series List Picker ─────────────────────────────────────
document.getElementById('series-modal-add-to-list-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    const picker = document.getElementById('series-list-picker');
    picker.classList.toggle('hidden');
    renderSeriesListPicker();
});

function renderSeriesListPicker() {
    const container = document.getElementById('series-list-picker-items');
    if (!seriesLists.length) {
        container.innerHTML = '<div class="list-picker-empty">No lists yet. Create one first!</div>';
        return;
    }

    container.innerHTML = '';
    seriesLists.forEach(list => {
        const inList = list.series.some(s => s.id === currentSeries.id);
        const item = document.createElement('div');
        item.className = `list-picker-item ${inList ? 'in-list' : ''}`;
        item.innerHTML = `
            <span>${escapeHtml(list.name)}</span>
            <span class="check">${inList ? '✓' : ''}</span>
        `;
        item.addEventListener('click', () => {
            toggleSeriesInList(list.id, currentSeries);
            renderSeriesListPicker();
        });
        container.appendChild(item);
    });
}

function toggleSeriesInList(listId, series) {
    const list = seriesLists.find(l => l.id === listId);
    if (!list) return;

    const idx = list.series.findIndex(s => s.id === series.id);
    if (idx >= 0) {
        list.series.splice(idx, 1);
    } else {
        list.series.push({
            id: series.id,
            name: series.name,
            poster_path: series.poster_path,
            backdrop_path: series.backdrop_path,
            first_air_date: series.first_air_date,
            vote_average: series.vote_average,
            overview: series.overview,
            genre_ids: series.genre_ids
        });
    }

    saveData('mt_series_lists', seriesLists);
    refreshCurrentView();
}

// ─── Series Watched View ────────────────────────────────────
const seriesWatchedSort = document.getElementById('series-watched-sort');
seriesWatchedSort.addEventListener('change', renderSeriesWatched);

function renderSeriesWatched() {
    const grid = document.getElementById('series-watched-grid');
    const empty = document.getElementById('series-watched-empty');
    grid.innerHTML = '';

    const entries = Object.values(watchedSeries).filter(e => e.status !== 'completed');
    if (entries.length === 0) {
        empty.classList.remove('hidden');
        return;
    }
    empty.classList.add('hidden');

    const sortBy = seriesWatchedSort.value;
    entries.sort((a, b) => {
        switch (sortBy) {
            case 'date-desc': return (b.watchedAt || 0) - (a.watchedAt || 0);
            case 'rating-desc': return getAverageRating(b) - getAverageRating(a);
            case 'rating-asc': return getAverageRating(a) - getAverageRating(b);
            case 'title-asc': return (a.series.name || '').localeCompare(b.series.name || '');
            case 'status': {
                const order = { 'watching': 0, 'plan-to-watch': 1, 'on-hold': 2, 'completed': 3, 'dropped': 4 };
                return (order[a.status] || 0) - (order[b.status] || 0);
            }
            default: return 0;
        }
    });

    entries.forEach(entry => grid.appendChild(createSeriesTile(entry.series)));
}

// ─── Series Lists View ──────────────────────────────────────
function renderSeriesLists() {
    const container = document.getElementById('series-lists-container');
    const empty = document.getElementById('series-lists-empty');
    container.innerHTML = '';

    if (seriesLists.length === 0) {
        empty.classList.remove('hidden');
        return;
    }
    empty.classList.add('hidden');

    seriesLists.forEach(list => {
        const card = document.createElement('div');
        card.className = 'list-card';
        card.innerHTML = `
            <div class="list-card-header">
                <div>
                    <h3>${escapeHtml(list.name)}</h3>
                    <div class="list-card-meta">${list.series.length} series${list.desc ? ' · ' + escapeHtml(list.desc) : ''}</div>
                </div>
                <div class="list-card-actions">
                    <button class="btn-icon expand-btn" title="Expand">&#9660;</button>
                    <button class="btn-icon danger delete-list-btn" title="Delete list">&#128465;</button>
                </div>
            </div>
            <div class="list-card-movies"></div>
        `;

        const header = card.querySelector('.list-card-header');
        const expandBtn = card.querySelector('.expand-btn');

        expandBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            card.classList.toggle('expanded');
            expandBtn.innerHTML = card.classList.contains('expanded') ? '&#9650;' : '&#9660;';
            if (card.classList.contains('expanded')) renderSeriesListItems(card, list);
        });

        header.addEventListener('click', () => {
            card.classList.toggle('expanded');
            expandBtn.innerHTML = card.classList.contains('expanded') ? '&#9650;' : '&#9660;';
            if (card.classList.contains('expanded')) renderSeriesListItems(card, list);
        });

        card.querySelector('.delete-list-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            if (confirm(`Delete "${list.name}"?`)) {
                seriesLists = seriesLists.filter(l => l.id !== list.id);
                saveData('mt_series_lists', seriesLists);
                renderSeriesLists();
            }
        });

        container.appendChild(card);
    });
}

function renderSeriesListItems(card, list) {
    const moviesDiv = card.querySelector('.list-card-movies');
    moviesDiv.innerHTML = '';

    if (list.series.length === 0) {
        moviesDiv.innerHTML = '<p class="list-empty-msg">No series in this list yet.</p>';
        return;
    }

    list.series.forEach(series => {
        const tile = document.createElement('div');
        tile.className = 'list-movie-tile';
        tile.innerHTML = `
            <img src="${posterUrl(series.poster_path)}" alt="${escapeHtml(series.name)}" title="${escapeHtml(series.name)}" loading="lazy">
            <button class="list-movie-remove" title="Remove from list">&times;</button>
        `;

        tile.querySelector('img').addEventListener('click', () => openSeriesModal(series));
        tile.querySelector('.list-movie-remove').addEventListener('click', (e) => {
            e.stopPropagation();
            toggleSeriesInList(list.id, series);
            renderSeriesListItems(card, list);
            const meta = card.querySelector('.list-card-meta');
            const updatedList = seriesLists.find(l => l.id === list.id);
            if (updatedList) {
                meta.textContent = `${updatedList.series.length} series${updatedList.desc ? ' · ' + escapeHtml(updatedList.desc) : ''}`;
            }
        });

        moviesDiv.appendChild(tile);
    });
}

// ─── Create Series List Modal ───────────────────────────────
const createSeriesListModal = document.getElementById('create-series-list-modal');

document.getElementById('create-series-list-btn').addEventListener('click', () => {
    createSeriesListModal.classList.remove('hidden');
    document.getElementById('new-series-list-name').focus();
});

createSeriesListModal.querySelector('.modal-overlay').addEventListener('click', () => createSeriesListModal.classList.add('hidden'));
createSeriesListModal.querySelector('.modal-close').addEventListener('click', () => createSeriesListModal.classList.add('hidden'));

document.getElementById('create-series-list-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('new-series-list-name').value.trim();
    if (!name) return;

    seriesLists.push({
        id: Date.now().toString(),
        name,
        desc: document.getElementById('new-series-list-desc').value.trim(),
        series: []
    });

    saveData('mt_series_lists', seriesLists);
    document.getElementById('new-series-list-name').value = '';
    document.getElementById('new-series-list-desc').value = '';
    createSeriesListModal.classList.add('hidden');
    renderSeriesLists();
});

// ─── Episode Capping (per-season episode counts from TMDB) ──
function getEpisodeCountForSeason(seasonNum) {
    if (!currentSeriesDetails || !currentSeriesDetails.seasons) return null;
    const season = currentSeriesDetails.seasons.find(s => s.season_number === seasonNum);
    return season ? season.episode_count : null;
}

function updateEpisodeCap() {
    const seasonInput = document.getElementById('series-season');
    const episodeInput = document.getElementById('series-episode');
    const seasonNum = parseInt(seasonInput.value) || 1;
    const maxEp = getEpisodeCountForSeason(seasonNum);

    if (maxEp) {
        episodeInput.max = maxEp;
        // Clamp current value if it exceeds the max
        if (parseInt(episodeInput.value) > maxEp) {
            episodeInput.value = maxEp;
        }
    } else {
        episodeInput.removeAttribute('max');
    }
}

// When season changes, update episode cap
document.getElementById('series-season').addEventListener('input', updateEpisodeCap);
document.getElementById('series-season').addEventListener('change', () => {
    const seasonInput = document.getElementById('series-season');
    const maxSeason = parseInt(seasonInput.max);
    if (maxSeason && parseInt(seasonInput.value) > maxSeason) {
        seasonInput.value = maxSeason;
    }
    if (parseInt(seasonInput.value) < 1) seasonInput.value = 1;
    updateEpisodeCap();
});

// When episode changes, clamp to max
document.getElementById('series-episode').addEventListener('change', () => {
    const episodeInput = document.getElementById('series-episode');
    const maxEp = parseInt(episodeInput.max);
    if (maxEp && parseInt(episodeInput.value) > maxEp) {
        episodeInput.value = maxEp;
    }
    if (parseInt(episodeInput.value) < 1) episodeInput.value = 1;
});

// ─── Series Completed View ──────────────────────────────────
const seriesCompletedSort = document.getElementById('series-completed-sort');
seriesCompletedSort.addEventListener('change', renderSeriesCompleted);

function renderSeriesCompleted() {
    const grid = document.getElementById('series-completed-grid');
    const empty = document.getElementById('series-completed-empty');
    grid.innerHTML = '';

    const entries = Object.values(watchedSeries).filter(e => e.status === 'completed');
    if (entries.length === 0) {
        empty.classList.remove('hidden');
        return;
    }
    empty.classList.add('hidden');

    const sortBy = seriesCompletedSort.value;
    entries.sort((a, b) => {
        switch (sortBy) {
            case 'date-desc': return (b.watchedAt || 0) - (a.watchedAt || 0);
            case 'rating-desc': return getAverageRating(b) - getAverageRating(a);
            case 'rating-asc': return getAverageRating(a) - getAverageRating(b);
            case 'title-asc': return (a.series.name || '').localeCompare(b.series.name || '');
            default: return 0;
        }
    });

    entries.forEach(entry => grid.appendChild(createSeriesTile(entry.series)));
}

// ─── Keyboard shortcuts ─────────────────────────────────────
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        if (!movieModal.classList.contains('hidden')) closeMovieModal();
        if (!seriesModal.classList.contains('hidden')) closeSeriesModal();
        if (!createListModal.classList.contains('hidden')) createListModal.classList.add('hidden');
        if (!createSeriesListModal.classList.contains('hidden')) createSeriesListModal.classList.add('hidden');
    }
    if (e.key === '/' && !e.target.closest('input, textarea, select')) {
        e.preventDefault();
        searchInput.focus();
    }
});

// ─── Genre Maps ─────────────────────────────────────────────
const genreMap = {
    28: 'Action', 12: 'Adventure', 16: 'Animation', 35: 'Comedy',
    80: 'Crime', 99: 'Documentary', 18: 'Drama', 10751: 'Family',
    14: 'Fantasy', 36: 'History', 27: 'Horror', 10402: 'Music',
    9648: 'Mystery', 10749: 'Romance', 878: 'Sci-Fi', 10770: 'TV Movie',
    53: 'Thriller', 10752: 'War', 37: 'Western'
};

const tvGenreMap = {
    10759: 'Action & Adventure', 16: 'Animation', 35: 'Comedy', 80: 'Crime',
    99: 'Documentary', 18: 'Drama', 10751: 'Family', 10762: 'Kids',
    9648: 'Mystery', 10763: 'News', 10764: 'Reality', 10765: 'Sci-Fi & Fantasy',
    10766: 'Soap', 10767: 'Talk', 10768: 'War & Politics', 37: 'Western'
};

// ─── Init ───────────────────────────────────────────────────
loadTrending();
