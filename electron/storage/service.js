const { openWorkspace, transaction } = require('./connection');
const repo = require('./repository');
const { postsRepository } = require('./posts');
const { normalize } = require('./workspace-data');

function workspaceService(dir, emit) {
  const db = openWorkspace(dir);
  const images = require('./post-images').postImages(db,dir);
  const directory=require('./group-directory').groupDirectory(db);
  return {
    directory,
    loadLibrary:()=>{const page=directory.page();return {...repo.read(db,false),groups:page.rows.slice(0,4),groupCount:page.total};},
    saveLibrary(data){const model=normalize({...data,groups:[]});transaction(db,()=>repo.write(db,model,{writeCaption:false,includeGroups:false}));},
    schedules: require('./schedules').scheduleService(db,dir),
    dashboard: days=>require('./dashboard').dashboard(db,days),
    images,
    queue: require('./queue-service').queueService(db,dir,emit),
    posts: postsRepository(db),
    archivedGroups: () => db.prepare('SELECT id,name AS label,canonical_url AS url,category_id AS folder FROM facebook_groups WHERE archived_at IS NOT NULL ORDER BY position,id').all(),
    restoreGroup(id) {
      if (typeof id !== 'string' || !id.trim()) throw new Error('Nhóm không hợp lệ.');
      db.prepare('UPDATE facebook_groups SET archived_at=NULL,updated_at=? WHERE id=? AND archived_at IS NOT NULL').run(Date.now(),id);
    },
    archiveGroup(id) {
      if (typeof id !== 'string' || !id.trim()) throw new Error('Nhóm không hợp lệ.');
      const now = Date.now();
      db.prepare('UPDATE facebook_groups SET archived_at=?,updated_at=?,selected=0 WHERE id=? AND archived_at IS NULL').run(now,now,id);
    },
    load: () => repo.read(db),
    save(data, options) {
      const next = normalize(data);
      transaction(db, () => repo.write(db,next,options));
    },
    close: () => db.close(),
  };
}
module.exports = { workspaceService };
