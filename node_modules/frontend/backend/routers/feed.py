from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from sqlalchemy import select, desc, func
from database import get_db
from models import FeedPost, User, FeedLike, FeedComment, UserRole
from routers.auth import get_current_user
from typing import List
from datetime import datetime
import schemas

router = APIRouter(prefix="/feed", tags=["feed"])

@router.get("", response_model=List[schemas.FeedPostResponse])
async def get_feed(limit: int = 50, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from models import Student, Organizer, Event
    from collections import defaultdict

    # 1. Fetch posts with author info
    posts_query = (
        select(FeedPost, User, Student, Organizer)
        .join(User, FeedPost.user_id == User.id)
        .outerjoin(Student, User.id == Student.user_id)
        .outerjoin(Organizer, User.id == Organizer.user_id)
        .order_by(desc(FeedPost.created_at))
        .limit(limit)
    )
    results = db.execute(posts_query).all()

    unique_rows = []
    seen_ids = set()
    for post, user, student, organizer in results:
        if post.id in seen_ids:
            continue
        seen_ids.add(post.id)
        unique_rows.append((post, user, student, organizer))

    if not unique_rows:
        return []

    post_ids = [post.id for post, _, _, _ in unique_rows]

    # 2. Bulk fetch likes counts
    likes_map = dict(
        db.execute(
            select(FeedLike.post_id, func.count(FeedLike.id))
            .where(FeedLike.post_id.in_(post_ids))
            .group_by(FeedLike.post_id)
        ).all()
    )

    # 3. Bulk fetch which posts are liked by current_user
    liked_post_ids = set(
        db.execute(
            select(FeedLike.post_id)
            .where(FeedLike.post_id.in_(post_ids), FeedLike.user_id == current_user.id)
        ).scalars().all()
    )

    # 4. Bulk fetch comments counts
    comments_count_map = dict(
        db.execute(
            select(FeedComment.post_id, func.count(FeedComment.id))
            .where(FeedComment.post_id.in_(post_ids))
            .group_by(FeedComment.post_id)
        ).all()
    )

    # 5. Bulk fetch comments + commenter info for all posts
    comments_rows = db.execute(
        select(FeedComment, User, Student)
        .join(User, FeedComment.user_id == User.id)
        .outerjoin(Student, User.id == Student.user_id)
        .where(FeedComment.post_id.in_(post_ids))
        .order_by(desc(FeedComment.created_at))
    ).all()

    comments_by_post = defaultdict(list)
    seen_comment_ids = set()
    for comment, c_user, c_student in comments_rows:
        if comment.id in seen_comment_ids:
            continue
        seen_comment_ids.add(comment.id)
        if len(comments_by_post[comment.post_id]) >= 100:
            continue
        c_name = c_student.name if c_student else "User"
        comments_by_post[comment.post_id].append(schemas.FeedCommentResponse(
            id=comment.id,
            user_id=c_user.id,
            user_name=c_name,
            content=comment.content,
            created_at=comment.created_at,
            parent_id=comment.parent_id
        ))

    # 6. Bulk resolve all tagged users and tagged events across all posts
    all_tagged_user_ids = set()
    all_tagged_event_ids = set()
    for post, _, _, _ in unique_rows:
        for uid in (post.tagged_users or []):
            all_tagged_user_ids.add(uid)
        for eid in (post.tagged_events or []):
            all_tagged_event_ids.add(eid)

    tagged_user_map = {}
    if all_tagged_user_ids:
        u_rows = db.execute(
            select(User.id, User.role, Student.name, Organizer.organization_name)
            .outerjoin(Student, User.id == Student.user_id)
            .outerjoin(Organizer, User.id == Organizer.user_id)
            .where(User.id.in_(all_tagged_user_ids))
        ).all()
        for uid, role, s_name, o_name in u_rows:
            name = "User"
            if role == UserRole.STUDENT and s_name:
                name = s_name
            elif role == UserRole.ORGANIZER and o_name:
                name = o_name
            tagged_user_map[uid] = {"id": uid, "name": name}

    tagged_event_map = {}
    if all_tagged_event_ids:
        e_rows = db.execute(
            select(Event.id, Event.title).where(Event.id.in_(all_tagged_event_ids))
        ).all()
        for eid, title in e_rows:
            tagged_event_map[eid] = {"id": eid, "name": title}

    posts_data = []
    for post, user, student, organizer in unique_rows:
        user_name = "User"
        if student:
            user_name = student.name
        elif organizer:
            user_name = organizer.organization_name

        t_users = [tagged_user_map[uid] for uid in (post.tagged_users or []) if uid in tagged_user_map]
        t_events = [tagged_event_map[eid] for eid in (post.tagged_events or []) if eid in tagged_event_map]

        posts_data.append(schemas.FeedPostResponse(
            id=post.id,
            content=post.content or "",
            user_id=user.id,
            user_name=user_name,
            created_at=post.created_at,
            media_urls=post.media_urls or [],
            likes_count=likes_map.get(post.id, 0),
            comments_count=comments_count_map.get(post.id, 0),
            is_liked=post.id in liked_post_ids,
            comments=comments_by_post.get(post.id, []),
            media_type=post.media_type,
            event_id=post.event_id,
            location=post.location,
            feeling=post.feeling,
            tagged_users=t_users,
            tagged_events=t_events
        ))

    return posts_data

@router.post("", response_model=schemas.FeedPostResponse)
async def create_post(
    post_data: schemas.FeedPostCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    try:
        print(f"DEBUG: create_post called. Content: {post_data.content}")
        
        # 1. Create Post
        timestamp = datetime.utcnow().isoformat()
        new_post = FeedPost(
            user_id=current_user.id,
            content=post_data.content,
            created_at=timestamp,
            media_urls=post_data.media_urls,
            media_type='image' if post_data.media_urls else 'text',
            event_id=post_data.event_id,
            location=post_data.location,
            feeling=post_data.feeling,
            tagged_users=post_data.tagged_users,
            tagged_events=post_data.tagged_events
        )
        db.add(new_post)
        db.commit()
        db.refresh(new_post)
        
        print(f"DEBUG: Post created. ID: {new_post.id}, Time: {new_post.created_at}")

        # 2. Fetch Name (Robust Method)
        from models import Student, Organizer, Event
        user_name = "User"
        
        # Check Student
        student = db.execute(select(Student).where(Student.user_id == current_user.id)).scalar_one_or_none()
        if student:
            user_name = student.name
            print(f"DEBUG: Found Student profile. Name: {user_name}")
        else:
            # Check Organizer
            organizer = db.execute(select(Organizer).where(Organizer.user_id == current_user.id)).scalar_one_or_none()
            if organizer:
                user_name = organizer.organization_name
                print(f"DEBUG: Found Organizer profile. Name: {user_name}")
            else:
                print("DEBUG: No profile found for user.")
        
        # Helper to resolve tags (duplicate of get_feed logic, should be refactored but inline for now)
        def resolve_tags(user_ids, event_ids):
            resolved_users = []
            if user_ids:
                users = db.execute(select(User).where(User.id.in_(user_ids))).scalars().all()
                for u in users:
                    name = "User"
                    if u.role == UserRole.STUDENT:
                         s = db.execute(select(Student).where(Student.user_id == u.id)).scalar_one_or_none()
                         if s: name = s.name
                    elif u.role == UserRole.ORGANIZER:
                         o = db.execute(select(Organizer).where(Organizer.user_id == u.id)).scalar_one_or_none()
                         if o: name = o.organization_name
                    resolved_users.append({"id": u.id, "name": name})

            resolved_events = []
            if event_ids:
                events = db.execute(select(Event).where(Event.id.in_(event_ids))).scalars().all()
                for e in events:
                    resolved_events.append({"id": e.id, "name": e.title})
            
            return resolved_users, resolved_events
            
        t_users, t_events = resolve_tags(new_post.tagged_users or [], new_post.tagged_events or [])

        # 3. Construct Response
        return schemas.FeedPostResponse(
            id=new_post.id,
            content=new_post.content or "", 
            user_id=current_user.id,
            user_name=str(user_name), 
            created_at=str(new_post.created_at or timestamp), # Fallback to initial timestamp
            media_urls=new_post.media_urls or [],
            likes_count=0,
            comments_count=0,
            is_liked=False,
            comments=[],
            # Missing fields required by Pydantic:
            media_type=new_post.media_type,
            event_id=new_post.event_id,
            location=new_post.location,
            feeling=new_post.feeling,
            tagged_users=t_users,
            tagged_events=t_events
        )
    except Exception as e:
        print(f"CREATE POST ERROR: {e}")
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Failed to create post: {str(e)}")

@router.post("/{post_id}/like")
async def toggle_like(
    post_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    # Check if exists
    existing = db.execute(
        select(FeedLike).where(
            (FeedLike.post_id == post_id) & (FeedLike.user_id == current_user.id)
        )
    ).scalar_one_or_none()

    if existing:
        db.delete(existing)
        db.commit()
        return {"status": "unliked"}
    else:
        new_like = FeedLike(
            post_id=post_id,
            user_id=current_user.id,
            created_at=datetime.utcnow().isoformat()
        )
        db.add(new_like)
        db.commit()
        return {"status": "liked"}

@router.post("/{post_id}/comment", response_model=schemas.FeedCommentResponse)
async def add_comment(
    post_id: int,
    comment_data: schemas.FeedCommentCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    new_comment = FeedComment(
        post_id=post_id,
        user_id=current_user.id,
        content=comment_data.content,
        created_at=datetime.utcnow().isoformat(),
        parent_id=comment_data.parent_id
    )
    db.add(new_comment)
    db.commit()
    
    # Fetch Name for response
    from models import Student, Organizer
    user_name = "User"
    if current_user.role == UserRole.STUDENT:
        student = db.execute(select(Student).where(Student.user_id == current_user.id)).scalar_one_or_none()
        if student: user_name = student.name
    elif current_user.role == UserRole.ORGANIZER:
        organizer = db.execute(select(Organizer).where(Organizer.user_id == current_user.id)).scalar_one_or_none()
        if organizer: user_name = organizer.organization_name

    return schemas.FeedCommentResponse(
        id=new_comment.id,
        user_id=current_user.id,
        user_name=user_name,
        content=new_comment.content,
        created_at=new_comment.created_at,
        parent_id=new_comment.parent_id
    )

@router.get("/taggable/events")
async def get_taggable_events(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from models import Booking, Volunteer, Event
    
    booked_ids = []
    # Bookings are linked to Student, not User directly
    if current_user.student_profile:
        booked_ids = db.execute(select(Booking.event_id).where(Booking.student_id == current_user.student_profile.id)).scalars().all()
    
    # Volunteers are linked to User directly
    volunteered_ids = db.execute(select(Volunteer.event_id).where(Volunteer.user_id == current_user.id)).scalars().all()
    
    all_ids = set(booked_ids + volunteered_ids)
    
    if not all_ids:
        return []
        
    events = db.execute(select(Event).where(Event.id.in_(all_ids))).scalars().all()
    return [{"id": e.id, "title": e.title} for e in events]

@router.get("/taggable/users")
async def get_taggable_users(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from models import user_follows, Student, Organizer
    # Users the current user follows
    
    # helper to get name 
    def get_name(u):
        if u.role == UserRole.STUDENT:
            s = db.execute(select(Student).where(Student.user_id == u.id)).scalar_one_or_none()
            return s.name if s else "User"
        elif u.role == UserRole.ORGANIZER:
            o = db.execute(select(Organizer).where(Organizer.user_id == u.id)).scalar_one_or_none()
            return o.organization_name if o else "Organizer"
        return "User"

    # Get followed User IDs
    # user_follows table: follower_id, followed_id
    stmt = select(User).join(user_follows, user_follows.c.followed_id == User.id).where(user_follows.c.follower_id == current_user.id)
    followed_users = db.execute(stmt).scalars().all()
    
    return [{"id": u.id, "name": get_name(u)} for u in followed_users]
